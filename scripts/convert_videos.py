import os
import sys
import subprocess
import numpy as np
from scipy import ndimage

WIDTH = 480
HEIGHT = 480
FPS = 24

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "videos")

VIDEO_MAP = {
    "待機動畫.mp4": "idle.webm",
    "醒來動畫.mp4": "wake.webm",
    "工作動畫.mp4": "work.webm",
    "里程碑動畫.mp4": "milestone.webm",
}


def remove_white_bg_frame(rgb: np.ndarray) -> np.ndarray:
    """
    Artifact-free white-background matting for anime desktop pet videos:
    1. Strict neutral-white criterion ((cmin >= 243) & (chroma <= 9) & (r - b <= 6))
       guarantees pale warm skin (cheeks, forehead, bare shoulders) is NEVER eroded.
    2. Border-connected flood fill removes all exterior white background.
    3. Conservative enclosed pure-white gap detector removes trapped white pockets
       between dark hair strands, sleeves, and bows without touching eyes/teeth/skin.
    4. 1-pixel analytical white-matte unblending cleans edge halo without eroding
       thin hair tips or ahoge.
    5. 4-pixel foreground RGB bleed into transparent pixels prevents YUV420p chroma
       subsampling blocks/greenish artifacts in VP9 alpha encoding.
    """
    r = rgb[:, :, 0].astype(np.float32)
    g = rgb[:, :, 1].astype(np.float32)
    b = rgb[:, :, 2].astype(np.float32)

    cmax = np.maximum(np.maximum(r, g), b)
    cmin = np.minimum(np.minimum(r, g), b)
    chroma = cmax - cmin
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    warmth = r - b  # Pale peach skin always has warmth >= 8..22; white bg has warmth ~ 0

    # 1. Strict neutral pure-white background candidate (never eats warm pale skin!)
    bg_core = (cmin >= 243.0) & (chroma <= 9.0) & (warmth <= 6.0)

    labeled, num_features = ndimage.label(bg_core)
    if num_features > 0:
        border_labels = np.unique(
            np.concatenate([
                labeled[0, :],
                labeled[-1, :],
                labeled[:, 0],
                labeled[:, -1],
            ])
        )
        border_labels = border_labels[border_labels > 0]
        bg_mask = np.isin(labeled, border_labels)
    else:
        bg_mask = np.zeros((HEIGHT, WIDTH), dtype=bool)

    # 2. Catch enclosed pure neutral-white background gaps (between dark hair/sleeves/bows)
    inner_cand = (cmin >= 245.0) & (chroma <= 7.0) & (warmth <= 5.0) & (~bg_mask)
    inner_labeled, inner_n = ndimage.label(inner_cand)
    if inner_n > 0:
        slices = ndimage.find_objects(inner_labeled)
        for idx, sl in enumerate(slices, start=1):
            if sl is None:
                continue
            comp = (inner_labeled[sl] == idx)
            area = int(comp.sum())
            if area < 18:
                continue
            comp_cmin = float(cmin[sl][comp].mean())
            comp_chroma = float(chroma[sl][comp].mean())
            comp_warmth = float(warmth[sl][comp].mean())
            if comp_cmin < 246.0 or comp_chroma > 6.5 or comp_warmth > 4.5:
                continue

            # Inspect 2..5px surrounding ring (skipping 1px anti-aliased edge)
            y0 = max(0, sl[0].start - 6)
            y1 = min(HEIGHT, sl[0].stop + 6)
            x0 = max(0, sl[1].start - 6)
            x1 = min(WIDTH, sl[1].stop + 6)
            sub_comp = (inner_labeled[y0:y1, x0:x1] == idx)
            ring = ndimage.binary_dilation(sub_comp, iterations=5) & (~ndimage.binary_dilation(sub_comp, iterations=1))
            ring_luma = luma[y0:y1, x0:x1][ring]
            ring_warm = warmth[y0:y1, x0:x1][ring]
            if ring_luma.size == 0:
                continue
            dark_frac = float(np.mean(ring_luma < 140.0))
            skin_frac = float(np.mean((ring_luma > 205.0) & (ring_warm > 7.0)))

            # Never remove anything mostly touching warm skin/face; remove true background holes
            if skin_frac > 0.42:
                continue
            if (dark_frac >= 0.50) or (area >= 65 and dark_frac >= 0.30 and comp_chroma <= 4.5):
                bg_mask[y0:y1, x0:x1] |= sub_comp

    # 3. Gentle 1px anti-aliased edge feathering + analytical white unblending
    # Only touch the immediate 1px boundary pixels that are light-blended with white
    dilated_1 = ndimage.binary_dilation(bg_mask, iterations=1)
    edge_1 = dilated_1 & (~bg_mask)

    alpha = np.full((HEIGHT, WIDTH), 255.0, dtype=np.float32)
    alpha[bg_mask] = 0.0

    out_r = r.copy()
    out_g = g.copy()
    out_b = b.copy()

    if np.any(edge_1):
        # Neutral white distance: 0 at pure white, larger for darker or saturated pixels
        dist_white = 255.0 - cmin
        # Protect warm skin edges (cheek/shoulder touching bg) from getting hollowed out
        is_skin_edge = (warmth >= 8.0) & (r >= 225.0) & (g >= 200.0)
        blend_cand = edge_1 & (~is_skin_edge) & (cmin >= 160.0) & (chroma <= 50.0)

        if np.any(blend_cand):
            # Map dist_white [10..95] -> opacity [0..1]
            a_est = np.clip((dist_white - 10.0) / 85.0, 0.0, 1.0)
            a_est = np.where(a_est < 0.14, 0.0, a_est)
            alpha[blend_cand] = a_est[blend_cand] * 255.0

            # Analytical white-matte decontamination: F = (C - (1 - a) * 255) / a
            semi = blend_cand & (alpha > 2.0) & (alpha < 252.0)
            if np.any(semi):
                a_norm = np.maximum(alpha[semi] / 255.0, 0.25)
                out_r[semi] = np.clip((r[semi] - (1.0 - a_norm) * 255.0) / a_norm, 0.0, 255.0)
                out_g[semi] = np.clip((g[semi] - (1.0 - a_norm) * 255.0) / a_norm, 0.0, 255.0)
                out_b[semi] = np.clip((b[semi] - (1.0 - a_norm) * 255.0) / a_norm, 0.0, 255.0)

    # 4. Foreground color bleed into adjacent transparent pixels (prevents YUV420p VP9 color bleeding/blocks!)
    opaque_src = alpha >= 160.0
    trans = alpha <= 2.0
    alpha[trans] = 0.0

    if np.any(opaque_src) and np.any(trans):
        bleed_zone = ndimage.binary_dilation(opaque_src, iterations=4) & (~opaque_src)
        if np.any(bleed_zone):
            _, nearest_idx = ndimage.distance_transform_edt(~opaque_src, return_indices=True)
            # Fill transparent bleed margin with clean nearest opaque RGB so YUV420 chroma never blends with black/white
            trans_bleed = bleed_zone & trans
            out_r[trans_bleed] = out_r[nearest_idx[0][trans_bleed], nearest_idx[1][trans_bleed]]
            out_g[trans_bleed] = out_g[nearest_idx[0][trans_bleed], nearest_idx[1][trans_bleed]]
            out_b[trans_bleed] = out_b[nearest_idx[0][trans_bleed], nearest_idx[1][trans_bleed]]

            # Also pull remaining near-zero-alpha pixels toward clean interior color
            far_trans = trans & (~trans_bleed)
            out_r[far_trans] = 0.0
            out_g[far_trans] = 0.0
            out_b[far_trans] = 0.0

    rgba = np.stack([out_r, out_g, out_b, alpha], axis=-1).astype(np.uint8)
    return rgba


def convert_video(src_path: str, dst_path: str) -> None:
    print(f"Converting {os.path.basename(src_path)} -> {os.path.basename(dst_path)} ...", flush=True)
    decode_cmd = [
        "ffmpeg", "-v", "error",
        "-i", src_path,
        "-f", "rawvideo",
        "-pix_fmt", "rgb24",
        "-"
    ]
    encode_cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo",
        "-pix_fmt", "rgba",
        "-s", f"{WIDTH}x{HEIGHT}",
        "-r", str(FPS),
        "-i", "-",
        "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuva420p",
        "-crf", "16",
        "-b:v", "0",
        "-deadline", "good",
        "-cpu-used", "3",
        "-auto-alt-ref", "0",
        "-an",
        dst_path
    ]

    dec = subprocess.Popen(decode_cmd, stdout=subprocess.PIPE)
    enc = subprocess.Popen(encode_cmd, stdin=subprocess.PIPE)

    frame_bytes = WIDTH * HEIGHT * 3
    count = 0
    try:
        while True:
            raw = dec.stdout.read(frame_bytes)
            if not raw or len(raw) < frame_bytes:
                break
            rgb = np.frombuffer(raw, dtype=np.uint8).reshape((HEIGHT, WIDTH, 3))
            rgba = remove_white_bg_frame(rgb)
            enc.stdin.write(rgba.tobytes())
            count += 1
    finally:
        if dec.stdout:
            dec.stdout.close()
        if enc.stdin:
            enc.stdin.close()
        dec.wait()
        enc.wait()

    if enc.returncode != 0:
        raise RuntimeError(f"ffmpeg encode failed for {src_path} with code {enc.returncode}")
    size_kb = os.path.getsize(dst_path) / 1024.0
    print(f"  Done! {count} frames, {size_kb:.1f} KB", flush=True)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for src_name, dst_name in VIDEO_MAP.items():
        src_path = os.path.join(ROOT, src_name)
        if not os.path.exists(src_path):
            print(f"WARNING: missing {src_path}", file=sys.stderr)
            continue
        dst_path = os.path.join(OUT_DIR, dst_name)
        convert_video(src_path, dst_path)


if __name__ == "__main__":
    main()

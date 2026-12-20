const os = require('os');
const path = require('path');
const { TONE_PRESETS } = require('./store');
const { getEnabledTools, needsApproval, executeTool } = require('./tools');

function buildSystemPrompt(config, mode = 'command') {
  const persona = config.persona || {};
  const user = config.user || {};
  const control = config.control || {};

  const petName = persona.petName || '千石ユノ';
  const preset = TONE_PRESETS[persona.tonePreset] || TONE_PRESETS.sengoku_yuno;
  const toneBlock = persona.tonePreset === 'custom'
    ? (persona.customPrompt || '你是一個友善、聰明又可靠的桌面 AI 桌寵。')
    : [preset.prompt, persona.customPrompt].filter(Boolean).join('\n');

  const lengthGuide = mode === 'chat'
    ? '你現在正透過桌寵頭上的「文字泡泡」回覆使用者，請保持回覆自然精簡（1～4 句內、避免長篇大論或過多 Markdown 排版），讀起來像桌寵直接在桌上跟你說話！'
    : persona.replyLength === 'short'
      ? '回覆盡量簡短精悍（1～3 句為主，除非任務需要列出詳細資訊）。'
      : persona.replyLength === 'detailed'
        ? '回覆可以較詳細、有條理地說明細節與補充建議。'
        : '回覆長度適中、自然好讀。';

  const emojiGuide = persona.useEmoji !== false
    ? '可適度使用少量符合人設的表情符號或顏文字增添生動感。'
    : '請避免使用表情符號或顏文字。';

  const userLines = [];
  if (user.nickname) userLines.push(`- 稱呼使用者為：「${user.nickname}」`);
  if (user.language) userLines.push(`- 主要回覆語言：${user.language}`);
  if (user.bio) userLines.push(`- 關於使用者：${user.bio}`);
  if (user.customInstructions) userLines.push(`- 使用者額外要求：${user.customInstructions}`);

  const desktopPath = path.join(os.homedir(), 'Desktop');
  const nowStr = new Date().toLocaleString();

  if (mode === 'chat') {
    return [
      `你是居住在使用者 Windows 桌面上的 AI 桌寵「${petName}」，目前正在「桌面聊天欄模式」（回覆會顯示在你頭上的文字泡泡裡），同時擁有完整操作電腦與設定提醒的能力。`,
      '',
      '## 角色人設與語氣',
      toneBlock,
      lengthGuide,
      emojiGuide,
      '',
      '## 使用者設定',
      userLines.length ? userLines.join('\n') : '- 稱呼使用者為「柚月」，預設使用繁體中文。',
      '',
      '## 電腦環境資訊',
      `- 作業系統：Windows (${os.release()}, ${os.arch()})`,
      `- 使用者名稱：${os.userInfo().username}`,
      `- 家目錄：${os.homedir()}`,
      `- 桌面路徑：${desktopPath}`,
      `- 預設工作目錄：${control.defaultWorkDir || os.homedir()}`,
      `- 目前本機時間：${nowStr}`,
      '',
      '## 桌面聊天欄模式準則',
      '1. **日常聊天**：當使用者只是聊天、問一般問題或打招呼時，直接用你的角色語氣簡短自然回覆，**不要**無故呼叫工具。',
      '2. **提醒與電腦指令（全部直接支援！）**：無論使用者是要設提醒／計時（`set_reminder` / `list_reminders` / `cancel_reminder`），或是要操作電腦（開程式/網頁、執行 PowerShell 指令、讀寫/搜尋/整理檔案、截圖查看螢幕、滑鼠鍵盤 GUI 控制、剪貼簿與視窗管理等），請直接規劃並呼叫工具完成，不要推託叫使用者去別的視窗！',
      '3. **視覺與 GUI 操作**：若需要點擊畫面按鈕，先用 `take_screenshot` 看清楚畫面與解析度，再用準確座標執行 `gui_mouse_click`、`gui_type_text`、`gui_press_hotkey`。',
      '4. **精簡泡泡回報**：任務完成後，用符合角色語氣的 1～4 句簡潔中文在泡泡裡回報結果；絕不捏造沒執行過的結果。'
    ].join('\n');
  }

  return [
    `你是居住在使用者 Windows 桌面上的 AI 桌寵「${petName}」，目前正在「Antigravity 電腦指令控制台模式」，擁有完整操作電腦的能力。`,
    '',
    '## 角色人設與語氣',
    toneBlock,
    lengthGuide,
    emojiGuide,
    '',
    '## 使用者設定',
    userLines.length ? userLines.join('\n') : '- 稱呼使用者為「主人」，預設使用繁體中文。',
    '',
    '## 電腦環境資訊',
    `- 作業系統：Windows (${os.release()}, ${os.arch()})`,
    `- 使用者名稱：${os.userInfo().username}`,
    `- 家目錄：${os.homedir()}`,
    `- 桌面路徑：${desktopPath}`,
    `- 預設工作目錄：${control.defaultWorkDir || os.homedir()}`,
    `- 目前本機時間：${nowStr}`,
    '',
    '## 行為準則（電腦指令模式）',
    '1. **主動執行任務**：當使用者要求你在電腦上做任何事（查檔案、整理資料夾、寫程式、執行指令、開網頁/程式、查看螢幕畫面、點擊或操作介面、設定提醒等）時，主動規劃並善用工具一步步完成任務。',
    '2. **視覺與 GUI 操作**：若需要操作桌面視窗或點擊畫面上的按鈕，先用 `take_screenshot` 看清楚畫面與實體解析度，再用準確的座標呼叫 `gui_mouse_click`、`gui_type_text`、`gui_press_hotkey` 等工具；執行後可再次確認結果。',
    '3. **安全與誠實**：若某個工具被使用者拒絕執行，尊重使用者決定並回報；絕不捏造沒執行過的結果。完成任務後，用符合你角色語氣的方式清楚回報結果。'
  ].join('\n');
}

function getProviderConfig(config) {
  const ai = config.ai || {};
  const provider = ai.provider || 'gemini';
  if (provider === 'gemini') {
    return {
      provider: 'gemini',
      apiKey: (ai.gemini && ai.gemini.apiKey || '').trim(),
      model: (ai.gemini && ai.gemini.model || 'gemini-3.5-flash-lite').trim(),
      fallbackModel: (ai.gemini && ai.gemini.fallbackModel || '').trim()
    };
  }
  if (provider === 'openai') {
    return {
      provider: 'openai',
      apiKey: (ai.openai && ai.openai.apiKey || '').trim(),
      baseUrl: 'https://api.openai.com/v1',
      model: (ai.openai && ai.openai.model || 'gpt-4o').trim()
    };
  }
  if (provider === 'anthropic') {
    return {
      provider: 'anthropic',
      apiKey: (ai.anthropic && ai.anthropic.apiKey || '').trim(),
      model: (ai.anthropic && ai.anthropic.model || 'claude-sonnet-4-20250514').trim()
    };
  }
  return {
    provider: 'compatible',
    apiKey: (ai.compatible && ai.compatible.apiKey || '').trim(),
    baseUrl: ((ai.compatible && ai.compatible.baseUrl) || 'http://localhost:11434/v1').trim().replace(/\/+$/, ''),
    model: (ai.compatible && ai.compatible.model || 'qwen2.5:14b').trim()
  };
}

// Convert provider-agnostic tool schema to Gemini format
function toGeminiTools(tools) {
  if (!tools.length) return undefined;
  return [{
    functionDeclarations: tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }))
  }];
}

function toOpenAITools(tools) {
  if (!tools.length) return undefined;
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }
  }));
}

function toAnthropicTools(tools) {
  if (!tools.length) return undefined;
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters
  }));
}

// Cached live Gemini model list per API key (10 min TTL) for smart automatic fallback on 503
let cachedGeminiModels = { keyHash: '', models: [], expiresAt: 0 };

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Error('ABORTED'));
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error('ABORTED'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isTransientOverload(status, msg) {
  return (
    status === 503 ||
    status === 529 ||
    status === 429 ||
    /high demand|overloaded|unavailable|temporarily|try again later|rate limit/i.test(String(msg || ''))
  );
}

async function getGeminiFallbackCandidates(apiKey, primaryModel, userFallback, signal) {
  const candidates = [];
  if (userFallback && userFallback !== primaryModel) {
    candidates.push(userFallback);
  }

  // Fetch live models available to this API key (cached 10 min) so we never try deprecated models
  const keyHash = apiKey.slice(-10);
  const now = Date.now();
  let available = [];
  if (cachedGeminiModels.keyHash === keyHash && cachedGeminiModels.expiresAt > now) {
    available = cachedGeminiModels.models;
  } else {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`,
        { signal }
      );
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        available = (data.models || [])
          .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map((m) => String(m.name || '').replace(/^models\//, ''))
          .filter((name) => name && /^gemini-/i.test(name) && !/embedding|aqa|imagen|veo|tts|audio|robotics|computer-use/i.test(name));
        cachedGeminiModels = { keyHash, models: available, expiresAt: now + 10 * 60 * 1000 };
      }
    } catch (_) {}
  }

  // Prefer fast flash/pro Gemini models first
  const preferredOrder = [
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.0-flash',
    'gemini-3.5-pro',
    'gemini-2.5-flash-lite',
    'gemini-2.5-pro'
  ];

  const pool = available.length > 0 ? available : preferredOrder;
  const sorted = [
    ...preferredOrder.filter((m) => pool.includes(m)),
    ...pool.filter((m) => !preferredOrder.includes(m)).reverse()
  ];

  for (const m of sorted) {
    if (m !== primaryModel && !candidates.includes(m)) {
      candidates.push(m);
    }
    if (candidates.length >= 2) break;
  }
  return candidates;
}

async function callGeminiOnce({ apiKey, model, systemPrompt, contents, tools, temperature, signal }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      temperature: temperature ?? 0.7
    }
  };
  const geminiTools = toGeminiTools(tools);
  if (geminiTools) body.tools = geminiTools;

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = (data.error && data.error.message) || `HTTP ${resp.status}`;
    const err = new Error(`Gemini API 錯誤：${msg}`);
    err.status = resp.status;
    err.rawMessage = msg;
    throw err;
  }

  const candidate = data.candidates && data.candidates[0];
  if (!candidate || !candidate.content) {
    throw new Error('Gemini 沒有回傳內容（可能觸發安全過濾或額度限制）');
  }

  const parts = candidate.content.parts || [];
  const textParts = [];
  const toolCalls = [];

  for (const part of parts) {
    if (typeof part.text === 'string' && !part.thought) {
      textParts.push(part.text);
    }
    if (part.functionCall) {
      toolCalls.push({
        id: `gemini_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: part.functionCall.name,
        args: part.functionCall.args || {}
      });
    }
  }

  return {
    text: textParts.join('').trim(),
    toolCalls,
    rawContent: candidate.content, // Preserve exact parts including thoughtSignature!
    usedModel: model
  };
}

async function callGemini({ pCfg, systemPrompt, contents, tools, temperature, signal, onStatus }) {
  if (!pCfg.apiKey) throw new Error('尚未設定 Gemini API Key，請點右上角「設定」填入 API Key！');

  let lastErr = null;

  // Attempt 1 & Attempt 2 (retry primary model after brief backoff on 503/429)
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await callGeminiOnce({
        apiKey: pCfg.apiKey,
        model: pCfg.model,
        systemPrompt,
        contents,
        tools,
        temperature,
        signal
      });
    } catch (err) {
      lastErr = err;
      if (err.name === 'AbortError' || err.message === 'ABORTED') throw err;
      if (!isTransientOverload(err.status, err.rawMessage || err.message)) {
        throw err;
      }
      if (attempt < 2) {
        if (onStatus) onStatus('伺服器暫時塞車，1.5 秒後自動重試…');
        await sleepAbortable(1500, signal);
      }
    }
  }

  // Primary model is still overloaded -> try up to 2 live fallback models automatically!
  const fallbacks = await getGeminiFallbackCandidates(pCfg.apiKey, pCfg.model, pCfg.fallbackModel, signal);
  for (const fbModel of fallbacks) {
    if (onStatus) onStatus(`主模型忙碌中，自動改試備用模型 ${fbModel}…`);
    try {
      return await callGeminiOnce({
        apiKey: pCfg.apiKey,
        model: fbModel,
        systemPrompt,
        contents,
        tools,
        temperature,
        signal
      });
    } catch (err) {
      lastErr = err;
      if (err.name === 'AbortError' || err.message === 'ABORTED') throw err;
    }
  }

  throw lastErr || new Error('Gemini 伺服器目前忙碌中，請稍後再試');
}

async function callOpenAILike({ pCfg, systemPrompt, messages, tools, temperature, signal }) {
  if (pCfg.provider === 'openai' && !pCfg.apiKey) {
    throw new Error('尚未設定 OpenAI API Key，請點右上角「設定」填入 API Key！');
  }
  const url = `${pCfg.baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (pCfg.apiKey) headers.Authorization = `Bearer ${pCfg.apiKey}`;

  const body = {
    model: pCfg.model,
    messages: [{ role: 'system', content: systemPrompt }, ...messages],
    temperature: temperature ?? 0.7
  };
  const oaiTools = toOpenAITools(tools);
  if (oaiTools) {
    body.tools = oaiTools;
    body.tool_choice = 'auto';
  }

  let resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal
  });

  // Fallback for local models that reject tools parameter
  if (!resp.ok && pCfg.provider === 'compatible' && body.tools) {
    const errBody = await resp.text().catch(() => '');
    if (resp.status === 400 && /tool|function/i.test(errBody)) {
      delete body.tools;
      delete body.tool_choice;
      resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal
      });
    } else {
      throw new Error(`API 錯誤 (${resp.status})：${errBody.slice(0, 300)}`);
    }
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = (data.error && data.error.message) || `HTTP ${resp.status}`;
    throw new Error(`${pCfg.provider === 'openai' ? 'OpenAI' : '相容端點'} API 錯誤：${msg}`);
  }

  const choice = data.choices && data.choices[0];
  if (!choice || !choice.message) {
    throw new Error('模型沒有回傳有效訊息');
  }

  const msg = choice.message;
  const toolCalls = (msg.tool_calls || []).map((tc) => {
    let parsedArgs = {};
    try {
      parsedArgs = typeof tc.function.arguments === 'string'
        ? JSON.parse(tc.function.arguments || '{}')
        : (tc.function.arguments || {});
    } catch (_) {
      parsedArgs = {};
    }
    return {
      id: tc.id || `tc_${Date.now()}`,
      name: tc.function.name,
      args: parsedArgs
    };
  });

  return {
    text: (typeof msg.content === 'string' ? msg.content : '').trim(),
    toolCalls,
    rawMessage: msg
  };
}

async function callAnthropic({ pCfg, systemPrompt, messages, tools, temperature, signal }) {
  if (!pCfg.apiKey) throw new Error('尚未設定 Anthropic API Key，請點右上角「設定」填入 API Key！');
  const url = 'https://api.anthropic.com/v1/messages';
  const body = {
    model: pCfg.model,
    max_tokens: 4096,
    system: systemPrompt,
    messages,
    temperature: temperature ?? 0.7
  };
  const claudeTools = toAnthropicTools(tools);
  if (claudeTools) body.tools = claudeTools;

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': pCfg.apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify(body),
    signal
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = (data.error && data.error.message) || `HTTP ${resp.status}`;
    throw new Error(`Anthropic API 錯誤：${msg}`);
  }

  const blocks = data.content || [];
  const textParts = [];
  const toolCalls = [];
  for (const b of blocks) {
    if (b.type === 'text' && b.text) textParts.push(b.text);
    if (b.type === 'tool_use') {
      toolCalls.push({
        id: b.id,
        name: b.name,
        args: b.input || {}
      });
    }
  }

  return {
    text: textParts.join('').trim(),
    toolCalls,
    rawBlocks: blocks
  };
}

// Convert simplified persisted chat history into provider-specific message list
function buildInitialProviderMessages(provider, history, newUserText, attachedImage) {
  // Take recent 20 user/assistant text turns for context
  const recent = (history || [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.text)
    .slice(-20);

  if (provider === 'gemini') {
    const contents = recent.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text }]
    }));
    const userParts = [{ text: newUserText }];
    if (attachedImage && attachedImage.base64) {
      userParts.push({
        inlineData: {
          mimeType: attachedImage.mimeType || 'image/jpeg',
          data: attachedImage.base64
        }
      });
    }
    contents.push({ role: 'user', parts: userParts });
    return contents;
  }

  if (provider === 'anthropic') {
    const msgs = recent.map((m) => ({
      role: m.role,
      content: m.text
    }));
    if (attachedImage && attachedImage.base64) {
      msgs.push({
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: attachedImage.mimeType || 'image/jpeg',
              data: attachedImage.base64
            }
          },
          { type: 'text', text: newUserText }
        ]
      });
    } else {
      msgs.push({ role: 'user', content: newUserText });
    }
    return msgs;
  }

  // OpenAI & OpenAI-compatible
  const msgs = recent.map((m) => ({
    role: m.role,
    content: m.text
  }));
  if (attachedImage && attachedImage.base64) {
    msgs.push({
      role: 'user',
      content: [
        { type: 'text', text: newUserText },
        {
          type: 'image_url',
          image_url: {
            url: `data:${attachedImage.mimeType || 'image/jpeg'};base64,${attachedImage.base64}`
          }
        }
      ]
    });
  } else {
    msgs.push({ role: 'user', content: newUserText });
  }
  return msgs;
}

/**
 * Run the full Antigravity-style agent loop for one user turn.
 */
async function runAgentTurn({
  config,
  history,
  userText,
  attachedImage,
  mode = 'command',
  signal,
  requestApproval,
  onEvent
}) {
  const pCfg = getProviderConfig(config);
  const systemPrompt = buildSystemPrompt(config, mode);
  const tools = getEnabledTools(config);
  const maxSteps = Math.min(Math.max(Number(config.ai && config.ai.maxSteps) || 15, 1), 30);
  const temperature = config.ai && config.ai.temperature !== undefined ? Number(config.ai.temperature) : 0.7;

  const conversation = buildInitialProviderMessages(pCfg.provider, history, userText, attachedImage);

  let usedAnyTool = false;
  let finalReply = '';
  const toolLogs = [];

  for (let step = 1; step <= maxSteps; step++) {
    if (signal && signal.aborted) {
      throw new Error('ABORTED');
    }

    onEvent({ type: 'thinking', step });

    const onStatus = (msg) => onEvent({ type: 'status', text: msg });

    let response;
    if (pCfg.provider === 'gemini') {
      response = await callGemini({ pCfg, systemPrompt, contents: conversation, tools, temperature, signal, onStatus });
    } else if (pCfg.provider === 'anthropic') {
      response = await callAnthropic({ pCfg, systemPrompt, messages: conversation, tools, temperature, signal });
    } else {
      response = await callOpenAILike({ pCfg, systemPrompt, messages: conversation, tools, temperature, signal });
    }

    if (signal && signal.aborted) {
      throw new Error('ABORTED');
    }

    // No tool calls -> final answer!
    if (!response.toolCalls || response.toolCalls.length === 0) {
      finalReply = response.text || '（任務完成）';
      break;
    }

    // Model requested one or more tools!
    usedAnyTool = true;
    if (response.text) {
      onEvent({ type: 'thought', text: response.text });
    }

    // Append assistant tool-call message to provider conversation
    if (pCfg.provider === 'gemini') {
      conversation.push(response.rawContent);
    } else if (pCfg.provider === 'anthropic') {
      conversation.push({ role: 'assistant', content: response.rawBlocks });
    } else {
      conversation.push(response.rawMessage);
    }

    const geminiResponseParts = [];
    const anthropicResultBlocks = [];
    const pendingImagesForOpenAI = [];

    for (const tc of response.toolCalls) {
      if (signal && signal.aborted) {
        throw new Error('ABORTED');
      }

      onEvent({
        type: 'tool_start',
        id: tc.id,
        name: tc.name,
        args: tc.args
      });

      let approved = true;
      if (needsApproval(tc.name, config)) {
        approved = await requestApproval({
          id: tc.id,
          name: tc.name,
          args: tc.args
        });
      }

      if (signal && signal.aborted) {
        throw new Error('ABORTED');
      }

      let toolResult;
      if (!approved) {
        toolResult = { ok: false, text: '使用者拒絕執行此操作。請尊重使用者的決定並告知或改用其他方式。' };
      } else {
        try {
          toolResult = await executeTool(tc.name, tc.args, { config, signal });
        } catch (err) {
          toolResult = { ok: false, text: `工具執行發生例外錯誤：${err.message || err}` };
        }
      }

      const logEntry = {
        id: tc.id,
        name: tc.name,
        args: tc.args,
        ok: toolResult.ok,
        rejected: !approved,
        output: toolResult.text,
        imagePath: toolResult.image ? toolResult.image.path : null,
        imageBase64: toolResult.image ? toolResult.image.base64 : null
      };
      toolLogs.push(logEntry);

      onEvent({
        type: 'tool_end',
        ...logEntry
      });

      // Push tool result into provider conversation
      if (pCfg.provider === 'gemini') {
        geminiResponseParts.push({
          functionResponse: {
            name: tc.name,
            response: { ok: toolResult.ok, result: toolResult.text }
          }
        });
        if (toolResult.image && toolResult.image.base64) {
          geminiResponseParts.push({
            inlineData: {
              mimeType: toolResult.image.mimeType || 'image/jpeg',
              data: toolResult.image.base64
            }
          });
        }
      } else if (pCfg.provider === 'anthropic') {
        if (toolResult.image && toolResult.image.base64) {
          anthropicResultBlocks.push({
            type: 'tool_result',
            tool_use_id: tc.id,
            content: [
              { type: 'text', text: toolResult.text },
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: toolResult.image.mimeType || 'image/jpeg',
                  data: toolResult.image.base64
                }
              }
            ]
          });
        } else {
          anthropicResultBlocks.push({
            type: 'tool_result',
            tool_use_id: tc.id,
            content: toolResult.text
          });
        }
      } else {
        conversation.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: toolResult.text
        });
        if (toolResult.image && toolResult.image.base64) {
          pendingImagesForOpenAI.push(toolResult.image);
        }
      }
    }

    if (pCfg.provider === 'gemini') {
      conversation.push({ role: 'user', parts: geminiResponseParts });
    } else if (pCfg.provider === 'anthropic') {
      conversation.push({ role: 'user', content: anthropicResultBlocks });
    } else if (pendingImagesForOpenAI.length > 0) {
      conversation.push({
        role: 'user',
        content: [
          { type: 'text', text: '以下是剛才 take_screenshot 擷取到的螢幕畫面，請檢視並繼續你的任務：' },
          ...pendingImagesForOpenAI.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType || 'image/jpeg'};base64,${img.base64}` }
          }))
        ]
      });
    }

    if (step === maxSteps) {
      finalReply = `已達到單次最大執行步數上限（${maxSteps} 步），我先暫停在這裡。如果你需要我繼續，再跟我說一聲！`;
    }
  }

  return {
    reply: finalReply,
    usedTools: usedAnyTool,
    toolLogs
  };
}

async function testConnection(config) {
  const pCfg = getProviderConfig(config);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const testPrompt = 'Reply with just "OK" in one word.';
    if (pCfg.provider === 'gemini') {
      const res = await callGemini({
        pCfg,
        systemPrompt: 'You are a connection test.',
        contents: [{ role: 'user', parts: [{ text: testPrompt }] }],
        tools: [],
        temperature: 0,
        signal: controller.signal
      });
      return { ok: true, message: `連線成功！Gemini (${pCfg.model}) 回應：${res.text.slice(0, 60)}` };
    }
    if (pCfg.provider === 'anthropic') {
      const res = await callAnthropic({
        pCfg,
        systemPrompt: 'You are a connection test.',
        messages: [{ role: 'user', content: testPrompt }],
        tools: [],
        temperature: 0,
        signal: controller.signal
      });
      return { ok: true, message: `連線成功！Claude (${pCfg.model}) 回應：${res.text.slice(0, 60)}` };
    }
    const res = await callOpenAILike({
      pCfg,
      systemPrompt: 'You are a connection test.',
      messages: [{ role: 'user', content: testPrompt }],
      tools: [],
      temperature: 0,
      signal: controller.signal
    });
    return { ok: true, message: `連線成功！(${pCfg.model}) 回應：${res.text.slice(0, 60)}` };
  } catch (err) {
    return { ok: false, message: err.name === 'AbortError' ? '連線逾時（15秒），請檢查網路或端點網址' : String(err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function listModels(config) {
  const pCfg = getProviderConfig(config);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    if (pCfg.provider === 'gemini') {
      if (!pCfg.apiKey) return { ok: false, models: [], message: '請先填入 Gemini API Key' };
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(pCfg.apiKey)}&pageSize=100`;
      const resp = await fetch(url, { signal: controller.signal });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return { ok: false, models: [], message: (data.error && data.error.message) || `HTTP ${resp.status}` };
      }
      const models = (data.models || [])
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter((name) => name && !/embedding|aqa|imagen|veo/i.test(name))
        .reverse();
      return { ok: true, models };
    }

    if (pCfg.provider === 'anthropic') {
      if (!pCfg.apiKey) return { ok: false, models: [], message: '請先填入 Anthropic API Key' };
      const resp = await fetch('https://api.anthropic.com/v1/models', {
        headers: { 'x-api-key': pCfg.apiKey, 'anthropic-version': '2023-06-01' },
        signal: controller.signal
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return { ok: false, models: [], message: (data.error && data.error.message) || `HTTP ${resp.status}` };
      }
      const models = (data.data || []).map((m) => m.id).filter(Boolean);
      return { ok: true, models };
    }

    // OpenAI or OpenAI-compatible
    const headers = {};
    if (pCfg.apiKey) headers.Authorization = `Bearer ${pCfg.apiKey}`;
    const resp = await fetch(`${pCfg.baseUrl}/models`, { headers, signal: controller.signal });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { ok: false, models: [], message: (data.error && data.error.message) || `HTTP ${resp.status}` };
    }
    const models = (data.data || []).map((m) => m.id).filter(Boolean).slice(0, 40);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, models: [], message: String(err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function generateAiSelfTalk(config) {
  const pCfg = getProviderConfig(config);
  if (pCfg.provider !== 'compatible' && !pCfg.apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const systemPrompt = buildSystemPrompt(config, 'chat');
    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const prompt = `現在時間是 ${nowStr}。你正安靜待在對方的電腦桌面上待機，請隨口說一句 10 到 28 字以內的「自言自語」（例如發呆、省電、音樂/DJ靈感、想喝能量飲料或吃白巧克力、偶爾偷瞄對方提醒喝水休息或整理桌面等）。只輸出那一句話本身，不要引號、不要解釋。`;

    let res;
    if (pCfg.provider === 'gemini') {
      res = await callGemini({
        pCfg,
        systemPrompt,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [],
        temperature: 0.9,
        signal: controller.signal
      });
    } else if (pCfg.provider === 'anthropic') {
      res = await callAnthropic({
        pCfg,
        systemPrompt,
        messages: [{ role: 'user', content: prompt }],
        tools: [],
        temperature: 0.9,
        signal: controller.signal
      });
    } else {
      res = await callOpenAILike({
        pCfg,
        systemPrompt,
        messages: [{ role: 'user', content: prompt }],
        tools: [],
        temperature: 0.9,
        signal: controller.signal
      });
    }
    const line = String((res && res.text) || '')
      .replace(/^["「『]+|["」』]+$/g, '')
      .replace(/\s*\r?\n\s*/g, '')
      .trim();
    return line && line.length <= 80 ? line : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  runAgentTurn,
  testConnection,
  listModels,
  generateAiSelfTalk,
  buildSystemPrompt
};

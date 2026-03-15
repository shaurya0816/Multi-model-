const express = require('express');
const router = express.Router();
const fetch = require('node-fetch');

// ─── Claude Streaming ─────────────────────────────────────────────────────────

async function streamClaude(apiKey, messages, model, systemPrompt, temperature, res, signal) {
  const body = {
    model,
    max_tokens: 8192,
    messages: messages.map(m => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.content
    })),
    stream: true,
    temperature: parseFloat(temperature) || 0.7,
  };

  if (systemPrompt && systemPrompt.trim()) {
    body.system = systemPrompt.trim();
  }

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    const errText = await response.text();
    let errMsg = errText;
    try {
      const parsed = JSON.parse(errText);
      errMsg = parsed.error?.message || errText;
    } catch {}
    sendSSE(res, { error: errMsg });
    return;
  }

  let inputTokens = 0;
  let outputTokens = 0;
  let buffer = '';

  for await (const chunk of response.body) {
    if (signal && signal.aborted) break;
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data);
        if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
          sendSSE(res, { token: parsed.delta.text });
        }
        if (parsed.type === 'message_start' && parsed.message?.usage) {
          inputTokens = parsed.message.usage.input_tokens || 0;
        }
        if (parsed.type === 'message_delta' && parsed.usage) {
          outputTokens = parsed.usage.output_tokens || 0;
        }
        if (parsed.type === 'message_stop') {
          sendSSE(res, { done: true, usage: { input: inputTokens, output: outputTokens, total: inputTokens + outputTokens } });
        }
      } catch (e) { /* ignore parse errors */ }
    }
  }
}

// ─── Gemini Streaming ─────────────────────────────────────────────────────────

async function streamGemini(apiKey, messages, model, systemPrompt, temperature, res, signal) {
  // Convert conversation history
  const geminiMessages = [];
  for (const msg of messages) {
    geminiMessages.push({
      role: msg.role === 'user' ? 'user' : 'model',
      parts: [{ text: msg.content }]
    });
  }

  const body = {
    contents: geminiMessages,
    generationConfig: {
      temperature: parseFloat(temperature) || 0.7,
      maxOutputTokens: 8192,
    }
  };

  if (systemPrompt && systemPrompt.trim()) {
    body.systemInstruction = {
      parts: [{ text: systemPrompt.trim() }]
    };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${apiKey}&alt=sse`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    const errText = await response.text();
    let errMsg = errText;
    try {
      const parsed = JSON.parse(errText);
      errMsg = parsed.error?.message || errText;
    } catch {}
    sendSSE(res, { error: errMsg });
    return;
  }

  let buffer = '';
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let doneSent = false;

  for await (const chunk of response.body) {
    if (signal && signal.aborted) break;
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (!data) continue;
      try {
        const parsed = JSON.parse(data);
        const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) sendSSE(res, { token: text });

        if (parsed.usageMetadata) {
          totalInputTokens = parsed.usageMetadata.promptTokenCount || 0;
          totalOutputTokens = parsed.usageMetadata.candidatesTokenCount || 0;
        }

        const finishReason = parsed.candidates?.[0]?.finishReason;
        if (finishReason && finishReason !== 'STOP' && finishReason !== 'MAX_TOKENS' && !text) {
          sendSSE(res, { error: `Generation stopped: ${finishReason}` });
        }
        if (finishReason === 'STOP' || finishReason === 'MAX_TOKENS') {
          if (!doneSent) {
            doneSent = true;
            sendSSE(res, { done: true, usage: { input: totalInputTokens, output: totalOutputTokens, total: totalInputTokens + totalOutputTokens } });
          }
        }
      } catch (e) { /* ignore parse errors */ }
    }
  }

  if (!doneSent) {
    sendSSE(res, { done: true, usage: { input: totalInputTokens, output: totalOutputTokens, total: totalInputTokens + totalOutputTokens } });
  }
}

// ─── OpenAI Streaming ─────────────────────────────────────────────────────────

async function streamOpenAI(apiKey, messages, model, systemPrompt, temperature, res, signal) {
  const openAIMessages = [];

  if (systemPrompt && systemPrompt.trim()) {
    openAIMessages.push({ role: 'system', content: systemPrompt.trim() });
  }

  for (const msg of messages) {
    openAIMessages.push({ role: msg.role, content: msg.content });
  }

  const body = {
    model,
    messages: openAIMessages,
    stream: true,
    temperature: parseFloat(temperature) || 0.7,
    max_tokens: 4096,
    stream_options: { include_usage: true }
  };

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    const errText = await response.text();
    let errMsg = errText;
    try {
      const parsed = JSON.parse(errText);
      errMsg = parsed.error?.message || errText;
    } catch {}
    sendSSE(res, { error: errMsg });
    return;
  }

  let buffer = '';

  for await (const chunk of response.body) {
    if (signal && signal.aborted) break;
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') {
        sendSSE(res, { done: true });
        continue;
      }
      if (!data) continue;
      try {
        const parsed = JSON.parse(data);
        const token = parsed.choices?.[0]?.delta?.content;
        if (token) sendSSE(res, { token });
        if (parsed.usage) {
          sendSSE(res, {
            usage: {
              input: parsed.usage.prompt_tokens || 0,
              output: parsed.usage.completion_tokens || 0,
              total: parsed.usage.total_tokens || 0
            }
          });
        }
      } catch (e) { /* ignore parse errors */ }
    }
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sendSSE(res, data) {
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

// ─── Route ────────────────────────────────────────────────────────────────────

router.post('/stream', async (req, res) => {
  const { provider, model, messages, systemPrompt, temperature } = req.body;

  if (!provider || !model) {
    return res.status(400).json({ error: 'Provider and model are required' });
  }
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'Messages array is required' });
  }

  const apiKey = global.apiKeys[provider];
  if (!apiKey) {
    return res.status(400).json({ error: `No API key registered for provider: ${provider}. Please add your API key in settings.` });
  }

  // Set SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // AbortController for client disconnect
  const abortController = new AbortController();
  req.on('close', () => abortController.abort());

  try {
    if (provider === 'claude') {
      await streamClaude(apiKey, messages, model, systemPrompt, temperature, res, abortController.signal);
    } else if (provider === 'gemini') {
      await streamGemini(apiKey, messages, model, systemPrompt, temperature, res, abortController.signal);
    } else if (provider === 'openai') {
      await streamOpenAI(apiKey, messages, model, systemPrompt, temperature, res, abortController.signal);
    } else {
      sendSSE(res, { error: `Unknown provider: ${provider}` });
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      console.error('Stream error:', err.message);
      sendSSE(res, { error: err.message });
    }
  }

  res.end();
});

module.exports = router;

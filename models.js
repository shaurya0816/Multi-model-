const express = require('express');
const router = express.Router();
const fetch = require('node-fetch');

// ─── Claude Models ────────────────────────────────────────────────────────────

async function getClaudeModels(apiKey) {
  try {
    const response = await fetch('https://api.anthropic.com/v1/models', {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      }
    });
    if (!response.ok) {
      const err = await response.text();
      throw new Error(err);
    }
    const data = await response.json();
    return {
      success: true,
      models: data.data
        .filter(m => m.id.includes('claude'))
        .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
        .map(m => ({
          id: m.id,
          name: m.display_name || formatModelName(m.id),
          provider: 'claude',
          contextWindow: getClaudeContext(m.id)
        }))
    };
  } catch (err) {
    console.error('Claude models error:', err.message);
    return {
      success: true,
      models: [
        { id: 'claude-opus-4-5', name: 'Claude Opus 4.5', provider: 'claude', contextWindow: '200K' },
        { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', provider: 'claude', contextWindow: '200K' },
        { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', provider: 'claude', contextWindow: '200K' },
        { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet', provider: 'claude', contextWindow: '200K' },
        { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku', provider: 'claude', contextWindow: '200K' },
        { id: 'claude-3-opus-20240229', name: 'Claude 3 Opus', provider: 'claude', contextWindow: '200K' },
      ]
    };
  }
}

// ─── Gemini Models ────────────────────────────────────────────────────────────

async function getGeminiModels(apiKey) {
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}&pageSize=50`
    );
    if (!response.ok) {
      const err = await response.text();
      throw new Error(err);
    }
    const data = await response.json();
    return {
      success: true,
      models: (data.models || [])
        .filter(m =>
          m.supportedGenerationMethods?.includes('generateContent') &&
          !m.name.includes('embedding') &&
          !m.name.includes('aqa')
        )
        .map(m => ({
          id: m.name.replace('models/', ''),
          name: m.displayName || m.name.replace('models/', ''),
          provider: 'gemini',
          contextWindow: m.inputTokenLimit ? `${Math.round(m.inputTokenLimit / 1000)}K` : 'N/A'
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    };
  } catch (err) {
    console.error('Gemini models error:', err.message);
    return {
      success: true,
      models: [
        { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', provider: 'gemini', contextWindow: '1M' },
        { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro', provider: 'gemini', contextWindow: '2M' },
        { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash', provider: 'gemini', contextWindow: '1M' },
        { id: 'gemini-1.5-flash-8b', name: 'Gemini 1.5 Flash 8B', provider: 'gemini', contextWindow: '1M' },
      ]
    };
  }
}

// ─── OpenAI Models ────────────────────────────────────────────────────────────

async function getOpenAIModels(apiKey) {
  try {
    const response = await fetch('https://api.openai.com/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` }
    });
    if (!response.ok) {
      const err = await response.text();
      throw new Error(err);
    }
    const data = await response.json();
    const chatPrefixes = ['gpt-4', 'gpt-3.5-turbo', 'o1', 'o3', 'o4'];
    return {
      success: true,
      models: data.data
        .filter(m => chatPrefixes.some(p => m.id.startsWith(p)) && !m.id.includes('instruct') && !m.id.includes('vision'))
        .sort((a, b) => b.created - a.created)
        .slice(0, 15)
        .map(m => ({
          id: m.id,
          name: formatModelName(m.id),
          provider: 'openai',
          contextWindow: getOpenAIContext(m.id)
        }))
    };
  } catch (err) {
    console.error('OpenAI models error:', err.message);
    return {
      success: true,
      models: [
        { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai', contextWindow: '128K' },
        { id: 'gpt-4o-mini', name: 'GPT-4o Mini', provider: 'openai', contextWindow: '128K' },
        { id: 'gpt-4-turbo', name: 'GPT-4 Turbo', provider: 'openai', contextWindow: '128K' },
        { id: 'gpt-3.5-turbo', name: 'GPT-3.5 Turbo', provider: 'openai', contextWindow: '16K' },
      ]
    };
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatModelName(id) {
  return id
    .replace(/-(\d{8})$/, '')
    .split('-')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function getClaudeContext(id) {
  if (id.includes('opus') || id.includes('sonnet') || id.includes('haiku')) return '200K';
  return '200K';
}

function getOpenAIContext(id) {
  if (id.includes('gpt-4o') || id.includes('gpt-4-turbo') || id.includes('o1') || id.includes('o3') || id.includes('o4')) return '128K';
  if (id.includes('gpt-4-32k')) return '32K';
  if (id.includes('gpt-4')) return '8K';
  if (id.includes('gpt-3.5-turbo-16k')) return '16K';
  return '4K';
}

// ─── Routes ───────────────────────────────────────────────────────────────────

router.get('/', async (req, res) => {
  const result = {};
  const errors = {};

  const promises = [];

  if (global.apiKeys.claude) {
    promises.push(
      getClaudeModels(global.apiKeys.claude)
        .then(data => { result.claude = data; })
        .catch(e => { errors.claude = e.message; })
    );
  }
  if (global.apiKeys.gemini) {
    promises.push(
      getGeminiModels(global.apiKeys.gemini)
        .then(data => { result.gemini = data; })
        .catch(e => { errors.gemini = e.message; })
    );
  }
  if (global.apiKeys.openai) {
    promises.push(
      getOpenAIModels(global.apiKeys.openai)
        .then(data => { result.openai = data; })
        .catch(e => { errors.openai = e.message; })
    );
  }

  await Promise.allSettled(promises);

  res.json({ models: result, errors });
});

router.get('/:provider', async (req, res) => {
  const { provider } = req.params;
  const apiKey = global.apiKeys[provider];

  if (!apiKey) {
    return res.status(400).json({ error: `No API key registered for provider: ${provider}` });
  }

  let result;
  if (provider === 'claude') result = await getClaudeModels(apiKey);
  else if (provider === 'gemini') result = await getGeminiModels(apiKey);
  else if (provider === 'openai') result = await getOpenAIModels(apiKey);
  else return res.status(400).json({ error: 'Unknown provider' });

  res.json(result);
});

module.exports = router;

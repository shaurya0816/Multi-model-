const express = require('express');
const cors = require('cors');
const path = require('path');

const modelsRouter = require('./routes/models');
const chatRouter = require('./routes/chat');

const app = express();
const PORT = process.env.PORT || 3000;

// In-memory API key storage (never exposed to frontend)
global.apiKeys = {};

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, '../public')));

// ─── API Key Management ───────────────────────────────────────────────────────

app.post('/api/keys', async (req, res) => {
  const { provider, apiKey } = req.body;
  if (!provider || !apiKey) {
    return res.status(400).json({ error: 'Provider and API key are required' });
  }
  const validProviders = ['claude', 'gemini', 'openai'];
  if (!validProviders.includes(provider)) {
    return res.status(400).json({ error: `Invalid provider. Must be one of: ${validProviders.join(', ')}` });
  }
  global.apiKeys[provider] = apiKey.trim();
  res.json({ success: true, provider, message: `${provider} API key saved` });
});

app.get('/api/keys', (req, res) => {
  const providers = Object.keys(global.apiKeys);
  res.json({ providers });
});

app.delete('/api/keys/:provider', (req, res) => {
  const { provider } = req.params;
  if (global.apiKeys[provider]) {
    delete global.apiKeys[provider];
    res.json({ success: true, message: `${provider} API key removed` });
  } else {
    res.status(404).json({ error: `No key found for ${provider}` });
  }
});

// ─── Routes ───────────────────────────────────────────────────────────────────

app.use('/api/models', modelsRouter);
app.use('/api/chat', chatRouter);

// ─── Catch-all ────────────────────────────────────────────────────────────────

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log('');
  console.log('  ╔════════════════════════════════════╗');
  console.log('  ║   Multi-Model AI Chat Platform     ║');
  console.log(`  ║   Running at http://localhost:${PORT}  ║`);
  console.log('  ╚════════════════════════════════════╝');
  console.log('');
  console.log('  Supported providers: Claude, Gemini, OpenAI');
  console.log('  Add API keys through the UI settings panel');
  console.log('');
});

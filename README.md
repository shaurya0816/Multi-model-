# ⬡ Nexus AI — Multi-Model Chat Platform

A complete, self-hosted AI chat interface supporting **Claude**, **Gemini**, and **OpenAI** models in a single unified interface.

---

## Features

- **Multi-provider support** — Claude (Anthropic), Gemini (Google), OpenAI
- **Auto model discovery** — Automatically lists all available models for your API keys
- **Streaming responses** — Real-time token streaming from all providers
- **Markdown + code rendering** — Full markdown with syntax-highlighted code blocks
- **Chat history** — Persistent conversations saved in browser localStorage
- **Model switching** — Switch models mid-conversation
- **Conversation memory** — Full context maintained per chat session
- **System prompt editor** — Custom system instructions per conversation
- **Temperature control** — Adjust creativity/precision
- **Export chats** — Export as Markdown or JSON
- **Import chats** — Re-import previously exported JSON chats
- **Regenerate responses** — Re-run any AI response
- **Stop generation** — Interrupt streaming at any time
- **Token usage display** — Track token consumption
- **Dark mode** — Beautiful deep-space dark theme
- **Responsive** — Works on desktop and mobile
- **Secure** — API keys stored server-side only, never exposed to browser

---

## Quick Start

### 1. Install dependencies

```bash
cd /path/to/project
npm install
```

### 2. Start the server

```bash
npm start
# or for development with auto-restart:
npm run dev
```

### 3. Open the app

Navigate to **http://localhost:3000**

### 4. Add API Keys

Click **"API Keys & Settings"** in the bottom-left sidebar and add your keys:

| Provider | Where to get it |
|----------|----------------|
| Claude (Anthropic) | https://console.anthropic.com/account/keys |
| Gemini (Google) | https://aistudio.google.com/app/apikey |
| OpenAI | https://platform.openai.com/api-keys |

After saving a key, models will be automatically fetched and displayed in the right panel.

---

## Project Structure

```
/
├── package.json
├── README.md
├── server/
│   ├── server.js              # Express server + API key management
│   └── routes/
│       ├── models.js          # Model listing (Claude, Gemini, OpenAI)
│       └── chat.js            # Streaming chat handler
└── public/
    ├── index.html             # Main UI
    ├── style.css              # Complete styling
    └── app.js                 # Frontend application logic
```

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/keys` | Save an API key `{ provider, apiKey }` |
| GET | `/api/keys` | List which providers have keys |
| DELETE | `/api/keys/:provider` | Remove an API key |
| GET | `/api/models` | Get all available models |
| GET | `/api/models/:provider` | Get models for a specific provider |
| POST | `/api/chat/stream` | Stream a chat response (SSE) |

---

## Security Notes

- API keys are stored **only in server memory** — they are never sent to the browser
- Keys reset when the server restarts (intentionally lightweight — add a `.env` file and `dotenv` for persistence if needed)
- All AI API calls are proxied through the backend

---

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Enter` | Send message |
| `Shift+Enter` | New line in message |
| `Ctrl/Cmd+N` | New chat |
| `Ctrl/Cmd+E` | Export current chat |
| `Escape` | Close modals |

---

## Configuration

To persist API keys across server restarts, create a `.env` file:

```env
PORT=3000
CLAUDE_API_KEY=sk-ant-...
GEMINI_API_KEY=AIza...
OPENAI_API_KEY=sk-...
```

Then add to `server.js`:

```js
require('dotenv').config();
if (process.env.CLAUDE_API_KEY) global.apiKeys.claude = process.env.CLAUDE_API_KEY;
if (process.env.GEMINI_API_KEY) global.apiKeys.gemini = process.env.GEMINI_API_KEY;
if (process.env.OPENAI_API_KEY) global.apiKeys.openai = process.env.OPENAI_API_KEY;
```

---

## Tech Stack

- **Backend**: Node.js + Express
- **Frontend**: Vanilla HTML/CSS/JavaScript
- **Markdown**: marked.js
- **Syntax highlighting**: highlight.js
- **Fonts**: Bricolage Grotesque + Outfit + JetBrains Mono
- **Storage**: Browser localStorage (chat history) + server memory (API keys)

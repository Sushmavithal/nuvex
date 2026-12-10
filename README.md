# Nexus AI Chatbox

A ChatGPT-style AI chat website built with Node.js (zero external dependencies) and modern HTML/CSS/JavaScript.

## Features
- **ChatGPT-like UI**: Dark & light themes, collapsible sidebar with saved chat history, streaming responses, code blocks with copy buttons, regenerate response, and stop generation.
- **Multi-Provider AI Support**: Works with **Google Gemini**, **OpenAI**, **Groq**, **OpenRouter**, **Anthropic Claude**, **Local Ollama**, or any **Custom OpenAI-Compatible** endpoint.
- **Built-in Free Knowledge Mode**: Works immediately even without an API key (math expressions, unit conversions, date/time, and live Wikipedia / DuckDuckGo factual lookup when online).

## Quick Start

1. Open a terminal in this folder:
   ```powershell
   cd C:\Users\Admin\.gemini\antigravity\scratch\ai-chatbox
   ```
2. (Optional) Copy `.env.example` to `.env` and add an API key (for example a free Google Gemini key from https://aistudio.google.com/ or Groq key from https://console.groq.com/). You can also paste your API key directly inside the website's **Settings** modal.
3. Start the server:
   ```powershell
   node server.mjs
   ```
4. Open your browser to `http://127.0.0.1:3000`.

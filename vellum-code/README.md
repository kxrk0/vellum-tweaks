# Vellum Code

Agentic AI coding companion for VSCode. Multi-provider, MCP-native, Vellum-monochrome aesthetic.

## Status

**M0 — walking skeleton.** Anthropic provider, 4 tools, basic chat + diff. Not yet published.

## Modes

| Mode | Behavior |
|---|---|
| **Ask** | Single-turn read-only Q&A |
| **Plan** | Multi-turn exploration + plan + user approval, then handoff to Agent |
| **Debug** | Hypothesis → log instrument → reproduce → root cause → targeted fix |
| **Multitask** | Parent task → parallel subagent dispatch → result merge |
| **Agent** | Full autonomy — all tools, no restrictions |

## Providers (Day 1)

- **Anthropic** (BYOK) — Claude Sonnet 4.6, Opus 4.7, Haiku 4.5
- **OpenAI** (BYOK) — GPT-5o family
- **Google AI Studio** (free tier) — Gemini 2.5 Flash
- **OpenRouter** (free models) — DeepSeek R1, Llama 3.3, Gemini Flash all free
- **Groq** (free tier) — Llama 3.3 70B, fast inference
- **DeepSeek** (trial credits) — Chat, Coder, Reasoner

## MCP

Day-1 native support. Configure servers via `.vscode/mcp.json` or workspace `vellumCode.mcp.servers` setting.

## Development

```bash
npm install
npm run watch     # esbuild + vite both in watch mode
# F5 in VSCode to launch Extension Development Host
```

## Build

```bash
npm run build
npm run package   # produces .vsix
```

## License

MIT

# crew bot v2

**crew bot v2** is a local-first AI coworker desktop workspace built with Electron, Solid.js, TypeScript, and Bun.

## Key Capabilities

- **Multi-Agent Desktop Workspace**: Persistent AI teammates with isolated local workspaces, independent model/reasoning configurations, crash-safe FIFO message queues, agent-to-agent messaging, shared channels, and automatic context compaction.
- **Multi-Provider Runtime Support**: Connect local and cloud AI backends including Codex, Claude, Grok, OpenCode, Gemini, Cursor, Cline, Kimi, Devin, GitHub Copilot, Mistral, custom OpenAI-compatible endpoints (Ollama, LM Studio, vLLM, etc.), and custom ACP agents.
- **Local-First Knowledge Base**: Full-featured three-pane knowledge workbench with hybrid FTS5 + vector RRF retrieval, local ONNX embeddings/reranking, document parsing & Vision OCR, fail-closed ACL & audit logging, embedded document reader, AI-assisted knowledge base builder, and grounded chat citation verification.
- **Zero-Trust Phone & Web Remote**: End-to-end encrypted (`Noise IKpsk2`) mobile & web client via self-hosted blind relay (`services/phone-relay`), featuring 6-digit SAS desktop pairing confirmation, temporary-default multi-host web shell, live remote browser interaction (mouse, keyboard, IME), and encrypted push notifications.
- **Embedded Browser & Computer Use**: Persistent agent-controlled Chromium browser with live inspection/control plus optional local Computer Use (`cua-driver`) automation.
- **Messaging & Connectors**: Built-in channel integrations (Feishu, DingTalk, WeCom, QQ, Telegram, WhatsApp, Discord, Slack, GitHub, MCP servers), visual workflow automation, and a local skills library.

## Quick Start

### Prerequisites

- [Bun](https://bun.sh/) `1.4.2`
- Node.js `24` (matches `.nvmrc`)

### Install & Run

```bash
git clone https://github.com/zzyxiangnian-star/crew-bot-v2.git
cd crew-bot-v2
bun install --frozen-lockfile
bun run dev
```

### Common Commands

| Command | Description |
| --- | --- |
| `bun run dev` | Start desktop app in development mode |
| `bun run build` | Build main, preload, and renderer bundles |
| `bun run build:web-client` | Build static mobile/web remote client (`out/mobile-pwa/`) |
| `bun run typecheck` | Run TypeScript typechecks across all workspaces |
| `bun run lint` | Run Biome lint checks |
| `bun run test:desktop` | Run desktop unit and integration test suite |
| `bun run package:win` | Build Windows x64 unpacked Electron package |

## Project Structure

- `src/main/` — Electron main process, IPC handlers, storage, updater, phone-remote host
- `src/backend/` — Agent runtime, provider drivers, knowledge base engine, embedded browser CDP, workflows, IM channels
- `src/renderer/` — Solid.js desktop UI and mobile/web remote client
- `packages/` — Shared workspace packages (`brand`, `contracts`, `i18n`, `logging`, `phone-e2e`, `team-client`, `telemetry`, `ui`, `user-errors`)
- `services/phone-relay/` — Zero-knowledge encrypted relay & static web client host

## License

Private repository. See [LICENSE](LICENSE).

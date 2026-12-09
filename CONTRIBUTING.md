# Contributing to crew bot v2

## Development Setup

```bash
git clone https://github.com/zzyxiangnian-star/crew-bot-v2.git
cd crew-bot-v2
bun install --frozen-lockfile
bun run dev
```

## Verification Before Committing

```bash
bun run lint
bun run typecheck
bun run test:desktop
```

Keep commits focused, avoid committing credentials or local build artifacts (`dist/`, `out/`, `.env`), and verify changes in an isolated profile before packaging.

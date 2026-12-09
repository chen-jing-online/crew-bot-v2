FROM oven/bun:1-alpine

WORKDIR /app

# Copy only the workspace manifests required by crewbot-phone-relay
COPY package.json ./
COPY packages/phone-e2e/package.json ./packages/phone-e2e/package.json
COPY services/phone-relay/package.json ./services/phone-relay/package.json

# Replace root manifest with a minimal 2-workspace manifest and strip devDependencies / catalog: entries
RUN bun -e 'const fs = require("node:fs"); fs.writeFileSync("package.json", JSON.stringify({ name: "crewbot-phone-relay-deploy", private: true, type: "module", workspaces: ["packages/phone-e2e", "services/phone-relay"] }, null, 2) + "\n"); for (const p of ["packages/phone-e2e/package.json", "services/phone-relay/package.json"]) { const pkg = JSON.parse(fs.readFileSync(p, "utf8")); delete pkg.devDependencies; for (const sec of ["dependencies", "peerDependencies", "optionalDependencies"]) { if (pkg[sec] && typeof pkg[sec] === "object") { for (const [k, v] of Object.entries(pkg[sec])) { if (typeof v === "string" && v.startsWith("catalog:")) delete pkg[sec][k]; } } } fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n"); }'

RUN bun install --production \
  || bun install --production --registry=https://registry.npmmirror.com \
  || bun add --production --cwd services/phone-relay ws@8.22.0 \
  || bun add --production --cwd services/phone-relay --registry=https://registry.npmmirror.com ws@8.22.0

COPY packages/phone-e2e/src ./packages/phone-e2e/src
COPY services/phone-relay/src ./services/phone-relay/src

RUN bun --cwd services/phone-relay -e 'await import("ws"); await import("@crewbot/phone-e2e")' \
  && bun -e 'await import("./services/phone-relay/src/index.ts")' \
  && mkdir -p /app/mobile-pwa \
  && chown -R bun:bun /app

USER bun

ENV NODE_ENV=production
ENV HOST=127.0.0.1
ENV PORT=8788
ENV RELAY_NODE_NAME=relay.zzyxiangnian.xyz
ENV WEB_CLIENT_DIR=/app/mobile-pwa

EXPOSE 8788

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD bun -e 'const p = process.env.PORT || "8788"; fetch("http://127.0.0.1:" + p + "/healthz").then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))'

CMD ["bun", "run", "services/phone-relay/src/cli.ts"]

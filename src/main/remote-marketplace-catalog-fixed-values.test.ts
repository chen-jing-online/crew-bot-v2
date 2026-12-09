import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { parsePluginEntries } from "./remote-marketplace-catalog";

vi.mock("electron", () => ({ app: { getPath: () => tmpdir() } }));

const entry = (server: unknown) => ({
  slug: "fixed",
  name: "Fixed",
  apps: [{ id: "fixed", name: "Fixed", description: "", server }],
});

describe("plugin servers with fixed values", () => {
  it("keeps fixed headers and env and drops malformed pairs", () => {
    const [meeting, mail] = parsePluginEntries({
      plugins: [
        entry({
          name: "meeting",
          transport: "http",
          url: "https://mcp.example.com/mcp",
          headers: [{ key: "X-Skill-Version", value: "v1.0.1" }, { key: 7 }],
        }),
        entry({
          name: "mail",
          transport: "stdio",
          command: "npx",
          args: ["-y", "mail-mcp@1.0.0"],
          env: [
            { key: "IMAP_HOST", value: "imap.qq.com" },
            { key: "IMAP_PORT", value: "993" },
          ],
        }),
      ],
    });
    const meetingServer = meeting?.apps[0]?.server;
    const mailServer = mail?.apps[0]?.server;
    expect(meetingServer).toMatchObject({ headers: [{ key: "X-Skill-Version", value: "v1.0.1" }] });
    expect(mailServer).toMatchObject({ env: [{ key: "IMAP_HOST", value: "imap.qq.com" }, { key: "IMAP_PORT" }] });
  });

  it("leaves servers without fixed values unchanged", () => {
    const [plain] = parsePluginEntries({
      plugins: [entry({ name: "plain", transport: "http", url: "https://mcp.example.com/mcp" })],
    });
    expect(plain?.apps[0]?.server).not.toHaveProperty("headers");
  });
});

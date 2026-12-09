import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AppLogo, EXPRESSION_SIZE_TIERS } from "@crewbot/brand";
import { SCALLOP_LOGO_PATH } from "@crewbot/brand/scallop-logo-shape";
import type { AttachmentSummary } from "@crewbot/contracts/ipc";
import { isAvatarSeed } from "@crewbot/contracts/ipc";
import {
  EXPRESSION_FACES,
  ExpressionAvatarPicker,
  ExpressionAvatarSvg,
  ExpressionWorkingCoordinator,
  expressionFaceById,
  expressionFaceForSeed,
  expressionFaceIdFromSeed,
  expressionSeedForFace,
  randomExpressionFace,
} from "@crewbot/ui/features/agents/AgentAvatar";
import { createFirstAgentDraft } from "@crewbot/ui/features/agents/FirstAgentSetup";
import { fileBadge } from "@crewbot/ui/features/conversation/AttachmentCards";
import { screen } from "@solidjs/testing-library";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function makeAttachment(name: string, previewKind: AttachmentSummary["previewKind"] = "text"): AttachmentSummary {
  return {
    id: `att-${name}`,
    name,
    size: 1024,
    kind: "file",
    mimeType: "text/plain",
    previewKind,
    previewUrl: null,
  };
}

function stubReducedMotion(matches: boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

describe("fileBadge extension priority", () => {
  it("prefers valid alphanumeric extensions up to 4 chars over previewKind text", () => {
    expect(fileBadge(makeAttachment("AGENTS.md", "text"))).toBe("MD");
    expect(fileBadge(makeAttachment("start-types.d.ts", "text"))).toBe("TS");
    expect(fileBadge(makeAttachment("config.json", "text"))).toBe("JSON");
    expect(fileBadge(makeAttachment("archive.tar.gz", "none"))).toBe("GZ");
    expect(fileBadge(makeAttachment("report.pdf", "pdf"))).toBe("PDF");
    expect(fileBadge(makeAttachment("styles.stylesheet", "text"))).toBe("TXT");
  });

  it("falls back to PDF / TXT / FILE when no valid extension is present", () => {
    expect(fileBadge(makeAttachment("README", "text"))).toBe("TXT");
    expect(fileBadge(makeAttachment(".gitignore", "text"))).toBe("TXT");
    expect(fileBadge(makeAttachment("document", "pdf"))).toBe("PDF");
    expect(fileBadge(makeAttachment("LICENSE", "none"))).toBe("FILE");
    expect(fileBadge(makeAttachment("build.123", "text"))).toBe("TXT");
  });
});

describe("expression avatar seeds and compatibility", () => {
  it("encodes and round-trips all 16 expressions as valid IPC avatar seeds", () => {
    expect(EXPRESSION_FACES).toHaveLength(16);
    for (const face of EXPRESSION_FACES) {
      const seed = expressionSeedForFace("chief", face.id);
      expect(seed).toBe(`chief:expr:${face.id}`);
      expect(isAvatarSeed(seed)).toBe(true);
      expect(expressionFaceIdFromSeed(seed)).toBe(face.id);
      expect(expressionFaceForSeed(seed).id).toBe(face.id);
    }
  });

  it("maps legacy :stick:, :face:, :flat:, :wireframe:, curated, and bare ID seeds deterministically", () => {
    const legacySeeds = [
      "chief:stick:guitarist",
      "research:face:3",
      "sales:flat:2",
      "ops:wireframe:1",
      "crewbot-curated-agent-writer",
      "chief",
      "research",
      "",
    ];
    const validIds = new Set<string>(EXPRESSION_FACES.map((face) => face.id));
    for (const seed of legacySeeds) {
      expect(expressionFaceIdFromSeed(seed)).toBeNull();
      const resolved = expressionFaceForSeed(seed).id;
      expect(validIds.has(resolved)).toBe(true);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        expect(expressionFaceForSeed(seed).id).toBe(resolved);
      }
    }
  });

  it("picks a random expression avoiding the current one and uses :flat: for new agent drafts", () => {
    for (const face of EXPRESSION_FACES) {
      for (const sample of [0, 0.25, 0.5, 0.999]) {
        expect(randomExpressionFace(face.id, () => sample).id).not.toBe(face.id);
      }
    }
    const draft = createFirstAgentDraft(() => 0.25);
    expect(draft.avatarSeed).toMatch(/:flat:\d+$/);
    expect(isAvatarSeed(draft.avatarSeed)).toBe(true);
  });
});

describe("four-tier sizing for AppLogo and ExpressionAvatarSvg", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("scales ring stroke widths on AppLogo and hides/restores cheeks on ExpressionAvatarSvg", async () => {
    const smile = expressionFaceById("smile");
    if (!smile) throw new Error("smile expression must exist");
    const expectedExprStroke = new Map<number, string>([
      [18, "3"],
      [24, "2.6"],
      [32, "2.15"],
      [48, "2"],
    ]);

    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => (
        <div>
          {EXPRESSION_SIZE_TIERS.map((tier) => (
            <div data-tier-row={String(tier)}>
              <AppLogo variant="production" size={tier} />
              <ExpressionAvatarSvg face={smile} size={tier} />
            </div>
          ))}
        </div>
      ),
      host,
    );

    try {
      await settle();
      const smallEyeWidths: number[] = [];
      const largeEyeWidths: number[] = [];
      for (const tier of EXPRESSION_SIZE_TIERS) {
        const row = host.querySelector(`[data-tier-row="${tier}"]`);
        const logo = row?.querySelector("svg.app-logo");
        const expr = row?.querySelector("svg.expression-avatar");
        expect(logo?.getAttribute("data-size-tier")).toBe(String(tier));
        expect(expr?.getAttribute("data-size-tier")).toBe(String(tier));
        const bodyPath = logo?.querySelector(".app-logo-body")?.getAttribute("d") ?? "";
        expect(bodyPath).toBe(SCALLOP_LOGO_PATH);
        const eyes = logo?.querySelectorAll(".app-logo-eye") ?? [];
        expect(eyes).toHaveLength(2);
        const eyeWidth = Number(eyes[0]?.getAttribute("width") ?? 0);
        expect(eyeWidth).toBeGreaterThan(0);
        if (tier <= 24) {
          smallEyeWidths.push(eyeWidth);
        } else {
          largeEyeWidths.push(eyeWidth);
        }
        expect(logo?.querySelector(".app-logo-tile")).toBeNull();
        expect(logo?.querySelector(".app-logo-mouth")).toBeNull();
        expect(logo?.querySelector(".app-logo-cheeks")).toBeNull();
        expect(expr?.getAttribute("stroke-width")).toBe(expectedExprStroke.get(tier));

        const exprCheeks = expr?.querySelector(".expr-cheeks");
        if (tier < 32) {
          expect(exprCheeks).toBeNull();
        } else {
          expect(exprCheeks).not.toBeNull();
        }
      }
      expect(Math.min(...smallEyeWidths)).toBeGreaterThan(Math.max(...largeEyeWidths));
    } finally {
      dispose();
      host.remove();
    }
  });

  it("generates build/icon.svg from the same frameless scallop geometry as AppLogo", () => {
    const iconSvg = readFileSync(resolve(process.cwd(), "build/icon.svg"), "utf8");
    expect(iconSvg).toContain(`d="${SCALLOP_LOGO_PATH}"`);
    expect(iconSvg).not.toContain('x="2" y="2" width="44" height="44"');
  });
});

describe("working expression coordinator and reduced motion", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("enforces at most one active working avatar and hands off when the active one stops", async () => {
    stubReducedMotion(false);
    const coordinator = new ExpressionWorkingCoordinator();
    const states = [false, false, false];
    const h1 = coordinator.register({
      motionAllowed: () => true,
      onActiveChange: (active) => {
        states[0] = active;
      },
    });
    const h2 = coordinator.register({
      motionAllowed: () => true,
      onActiveChange: (active) => {
        states[1] = active;
      },
    });
    const h3 = coordinator.register({
      motionAllowed: () => true,
      onActiveChange: (active) => {
        states[2] = active;
      },
    });
    h1.setWorking(true);
    h2.setWorking(true);
    h3.setWorking(true);
    expect(coordinator.activeCount).toBe(1);
    expect(states).toEqual([true, false, false]);
    h1.setWorking(false);
    expect(coordinator.activeCount).toBe(1);
    expect(states).toEqual([false, true, false]);
    h2.dispose();
    h3.dispose();
    h1.dispose();

    const smile = expressionFaceById("smile");
    const happy = expressionFaceById("happy");
    const star = expressionFaceById("star");
    if (!smile || !happy || !star) throw new Error("expression presets missing");

    const [stateOne, setStateOne] = createSignal<"working" | "idle">("working");
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => (
        <div>
          <ExpressionAvatarSvg face={smile} size={32} state={stateOne()} />
          <ExpressionAvatarSvg face={happy} size={32} state="working" />
          <ExpressionAvatarSvg face={star} size={32} state="working" />
        </div>
      ),
      host,
    );

    try {
      await settle();
      const svgs = [...host.querySelectorAll("svg.expression-avatar")];
      expect(svgs).toHaveLength(3);
      expect(svgs.filter((svg) => svg.getAttribute("data-motion-state") === "working")).toHaveLength(1);
      expect(svgs[0]?.getAttribute("data-motion-state")).toBe("working");

      setStateOne("idle");
      await settle();
      expect(svgs.filter((svg) => svg.getAttribute("data-motion-state") === "working")).toHaveLength(1);
      expect(svgs[0]?.getAttribute("data-motion-state")).toBe("rest");
      expect(svgs[1]?.getAttribute("data-motion-state")).toBe("working");
    } finally {
      dispose();
      host.remove();
    }
  });

  it("keeps all working avatars at rest when prefers-reduced-motion is active", async () => {
    stubReducedMotion(true);
    const smile = expressionFaceById("smile");
    const wink = expressionFaceById("wink");
    if (!smile || !wink) throw new Error("expression presets missing");

    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => (
        <div>
          <ExpressionAvatarSvg face={smile} size={32} state="working" />
          <ExpressionAvatarSvg face={wink} size={32} state="working" />
        </div>
      ),
      host,
    );

    try {
      await settle();
      const svgs = [...host.querySelectorAll("svg.expression-avatar")];
      expect(svgs).toHaveLength(2);
      for (const svg of svgs) {
        expect(svg.getAttribute("data-motion-state")).toBe("rest");
      }
    } finally {
      dispose();
      host.remove();
    }
  });
});

describe("ExpressionAvatarPicker", () => {
  it("renders all 16 choices, marks selected state, and fires onSelect", async () => {
    const picked: string[] = [];
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => <ExpressionAvatarPicker selectedId="star" onSelect={(face) => picked.push(face.id)} />,
      host,
    );

    try {
      await settle();
      const buttons = screen.getAllByRole("button");
      expect(buttons).toHaveLength(16);
      expect(screen.getByRole("button", { name: "Starry-eyed" }).getAttribute("aria-pressed")).toBe("true");
      screen.getByRole("button", { name: "Cat" }).click();
      expect(picked).toEqual(["cat"]);
    } finally {
      dispose();
      host.remove();
    }
  });
});

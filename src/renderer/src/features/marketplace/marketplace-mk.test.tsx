import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { MarketplaceSkillSummary } from "@crewbot/contracts/ipc";
import { MarketplaceShowcase, newestSkills, topStarredSkills } from "@crewbot/ui/features/marketplace/Marketplace";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketplaceStory } from "../../../stories/marketplace-story-support";

const STARRED_SKILLS: readonly MarketplaceSkillSummary[] = [
  {
    id: "skill-alpha",
    slug: "alpha",
    name: "Alpha Workflow",
    tagline: "Automate code checks and pull requests.",
    description: "Automate code checks and pull requests.",
    category: "coding",
    creatorName: "team-a",
    version: 2,
    installs: 1200,
    stars: 18400,
    featured: true,
    verified: true,
    iconUrl: null,
    updatedAt: "2026-10-12T08:00:00.000Z",
  },
  {
    id: "skill-beta",
    slug: "beta",
    name: "Beta Docs",
    tagline: "Draft and polish structured specs.",
    description: "Draft and polish structured specs.",
    category: "documents",
    creatorName: "team-b",
    version: 1,
    installs: 900,
    stars: 42100,
    featured: true,
    verified: true,
    iconUrl: null,
    updatedAt: "2026-10-10T08:00:00.000Z",
  },
  {
    id: "skill-gamma",
    slug: "gamma",
    name: "Gamma Design",
    tagline: "Audit layout rhythm and visual tokens.",
    description: "Audit layout rhythm and visual tokens.",
    category: "design",
    creatorName: "team-c",
    version: 3,
    installs: 800,
    stars: 9500,
    featured: false,
    verified: true,
    iconUrl: null,
    updatedAt: "2026-10-11T08:00:00.000Z",
  },
  {
    id: "skill-delta",
    slug: "delta",
    name: "Delta Charts",
    tagline: "Build repeatable SQL metrics.",
    description: "Build repeatable SQL metrics.",
    category: "data-analytics",
    creatorName: "team-d",
    version: 1,
    installs: 400,
    stars: 3100,
    featured: false,
    verified: false,
    iconUrl: null,
    updatedAt: "2026-10-09T08:00:00.000Z",
  },
];

function mockReducedMotion(matches: boolean) {
  const media = {
    matches,
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => media),
  );
}

describe("MK-2 MarketplaceShowcase carousel and promo cards", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("ranks top 3 skills strictly by real positive stars and omits unstarred skills", () => {
    const first = STARRED_SKILLS[0];
    if (!first) throw new Error("Missing sample skill");
    const { stars: _firstStars, ...firstWithoutStars } = first;
    const unstarred: MarketplaceSkillSummary = { ...first, id: "skill-zero", stars: 0 };
    const missingStars: MarketplaceSkillSummary = { ...firstWithoutStars, id: "skill-none" };
    const top = topStarredSkills([...STARRED_SKILLS, unstarred, missingStars], 3);
    expect(top.map((skill) => skill.id)).toEqual(["skill-beta", "skill-alpha", "skill-gamma"]);
    expect(topStarredSkills([unstarred, missingStars], 3)).toEqual([]);
  });

  it("renders top 3 starred slides with keyboard controls, hides publish card without docs URL, and runs quick start", async () => {
    mockReducedMotion(false);
    const onOpenSkill = vi.fn();
    const onQuickStart = vi.fn();

    render(() => <MarketplaceShowcase skills={STARRED_SKILLS} onOpenSkill={onOpenSkill} onQuickStart={onQuickStart} />);

    const carousel = screen.getByRole("region", { name: "Featured skills" });
    expect(carousel).toHaveAttribute("aria-roledescription", "carousel");
    expect(screen.getByRole("heading", { level: 2, name: "Beta Docs" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3, name: "Publish your own skill" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    expect(onOpenSkill).toHaveBeenCalledWith(STARRED_SKILLS[1]);

    fireEvent.keyDown(carousel, { key: "ArrowRight" });
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 2, name: "Alpha Workflow" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 2, name: "Gamma Design" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Install your first skill in three steps" }));
    expect(onQuickStart).toHaveBeenCalledOnce();
  });

  it("auto-advances every 6 seconds, pauses on hover, and disables autoplay under prefers-reduced-motion", async () => {
    vi.useFakeTimers();
    mockReducedMotion(false);

    const { unmount } = render(() => <MarketplaceShowcase skills={STARRED_SKILLS} onOpenSkill={vi.fn()} />);
    const carousel = screen.getByRole("region", { name: "Featured skills" });
    expect(screen.getByRole("heading", { level: 2, name: "Beta Docs" })).toBeInTheDocument();

    await vi.advanceTimersByTimeAsync(6000);
    expect(screen.getByRole("heading", { level: 2, name: "Alpha Workflow" })).toBeInTheDocument();

    fireEvent.pointerEnter(carousel);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(12000);
    expect(screen.getByRole("heading", { level: 2, name: "Alpha Workflow" })).toBeInTheDocument();

    fireEvent.pointerLeave(carousel);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(6000);
    expect(screen.getByRole("heading", { level: 2, name: "Gamma Design" })).toBeInTheDocument();
    unmount();

    mockReducedMotion(true);
    render(() => <MarketplaceShowcase skills={STARRED_SKILLS} onOpenSkill={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 2, name: "Beta Docs" })).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(18000);
    expect(screen.getByRole("heading", { level: 2, name: "Beta Docs" })).toBeInTheDocument();
  });

  it("hides the carousel completely when no skill has real stars", () => {
    const noStarSkills: MarketplaceSkillSummary[] = STARRED_SKILLS.map(({ stars: _stars, ...skill }) => skill);
    render(() => <MarketplaceShowcase skills={noStarSkills} onOpenSkill={vi.fn()} onQuickStart={vi.fn()} />);
    expect(screen.queryByRole("region", { name: "Featured skills" })).toBeNull();
    expect(
      screen.getByRole("heading", { level: 3, name: "Install your first skill in three steps" }),
    ).toBeInTheDocument();
  });
});

const MK3_SKILLS: readonly MarketplaceSkillSummary[] = [
  ...STARRED_SKILLS,
  {
    id: "skill-epsilon",
    slug: "epsilon",
    name: "Epsilon Meetings",
    tagline: "Turn notes into action items.",
    description: "Turn notes into action items.",
    category: "productivity",
    creatorName: "team-e",
    version: 2,
    installs: 1500,
    stars: 24800,
    featured: true,
    verified: true,
    section: "for-you",
    iconUrl: null,
    updatedAt: "2026-10-16T08:00:00.000Z",
  },
  {
    id: "skill-zeta",
    slug: "zeta",
    name: "Zeta Release",
    tagline: "Check release notes before shipping.",
    description: "Check release notes before shipping.",
    category: "coding",
    creatorName: "team-z",
    version: 1,
    installs: 700,
    stars: 1200,
    featured: false,
    verified: false,
    section: "new",
    iconUrl: null,
    updatedAt: "2026-10-15T08:00:00.000Z",
  },
];

describe("MK-3 star leaderboard, For You, New skills, scenarios, and unified cards", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("sorts newestSkills strictly descending by real updatedAt timestamps", () => {
    const ordered = newestSkills(MK3_SKILLS, 4);
    expect(ordered.map((skill) => skill.id)).toEqual(["skill-epsilon", "skill-zeta", "skill-alpha", "skill-gamma"]);
  });

  it("renders Top 5 star leaderboard with top-3 highlights, 4 For You cards, New skills, and scenario filtering", async () => {
    mockReducedMotion(true);
    render(() => (
      <MarketplaceStory
        outcome="connects"
        skillsOverride={MK3_SKILLS}
        noSkills
        start={(nav) =>
          nav.set((draft) => {
            draft.scope = "discover";
            draft.tab = "skills";
          })
        }
      />
    ));

    const leaderboard = await screen.findByRole("region", { name: "Top starred" });
    const rows = within(leaderboard).getAllByRole("listitem");
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent("Beta Docs");
    expect(rows[1]).toHaveTextContent("Epsilon Meetings");
    expect(rows[2]).toHaveTextContent("Alpha Workflow");
    expect(rows[3]).toHaveTextContent("Gamma Design");
    expect(rows[4]).toHaveTextContent("Delta Charts");

    expect(rows[0]?.querySelector(".marketplace-rank-num")).toHaveAttribute("data-top", "true");
    expect(rows[2]?.querySelector(".marketplace-rank-num")).toHaveAttribute("data-top", "true");
    expect(rows[3]?.querySelector(".marketplace-rank-num")).not.toHaveAttribute("data-top");

    const forYou = screen.getByRole("region", { name: "For you" });
    const forYouCards = within(forYou).getAllByRole("article");
    expect(forYouCards.length).toBeLessThanOrEqual(4);
    expect(within(forYou).getAllByText("Verified").length).toBeGreaterThan(0);

    const newSection = screen.getByRole("region", { name: "New Skills" });
    const newHeadings = within(newSection).getAllByRole("heading", { level: 3 });
    expect(newHeadings[0]).toHaveTextContent("Epsilon Meetings");
    expect(newHeadings[1]).toHaveTextContent("Zeta Release");

    const scenarios = screen.getByRole("region", { name: "Browse by scenario" });
    const codingScenario = within(scenarios).getByRole("button", { name: "Coding" });
    fireEvent.click(codingScenario);

    const filters = screen.getByRole("group", { name: "Filter by category" });
    await waitFor(() => {
      expect(within(filters).getByRole("button", { name: "Coding" })).toHaveAttribute("aria-pressed", "true");
    });
  });

  it("hides both carousel and star leaderboard when catalog skills have no real stars", async () => {
    mockReducedMotion(true);
    const unstarred: MarketplaceSkillSummary[] = MK3_SKILLS.map(({ stars: _stars, ...skill }) => skill);
    render(() => (
      <MarketplaceStory
        outcome="connects"
        skillsOverride={unstarred}
        noSkills
        start={(nav) =>
          nav.set((draft) => {
            draft.scope = "discover";
            draft.tab = "skills";
          })
        }
      />
    ));

    expect(await screen.findByRole("region", { name: "For you" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Featured skills" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Top starred" })).toBeNull();
  });

  it("renders Connectors tab cards with unified footer meta and actions", async () => {
    render(() => (
      <MarketplaceStory
        outcome="connects"
        start={(nav) =>
          nav.set((draft) => {
            draft.scope = "discover";
            draft.tab = "apps";
          })
        }
      />
    ));

    const forYou = await screen.findByRole("region", { name: "For you" });
    const firstCard = within(forYou).getAllByRole("article")[0];
    expect(firstCard?.querySelector(".marketplace-compact-foot")).not.toBeNull();
    expect(firstCard?.querySelector(".marketplace-compact-meta")).not.toBeNull();
    expect(firstCard?.querySelector(".marketplace-compact-actions")).not.toBeNull();
  });

  it("vertically centers the sliding tab indicator and triggers inside the 36px Marketplace scope bar", () => {
    const slidingTabsCss = readFileSync(resolve(process.cwd(), "packages/ui/src/styles/sliding-tabs.css"), "utf8");
    const marketplaceCss = readFileSync(
      resolve(process.cwd(), "packages/ui/src/features/marketplace/marketplace.css"),
      "utf8",
    );

    expect(slidingTabsCss).toMatch(
      /\.ui-sliding-tabs\s*\{[^}]*--sliding-tabs-inset:\s*3px;[^}]*padding:\s*var\(--sliding-tabs-inset\);/u,
    );
    expect(slidingTabsCss).toMatch(
      /\.ui-sliding-tabs-pill\s*\{[^}]*top:\s*var\(--sliding-tabs-inset\);[^}]*bottom:\s*var\(--sliding-tabs-inset\);[^}]*height:\s*auto;/u,
    );
    expect(slidingTabsCss).toMatch(
      /\.ui-sliding-tabs-trigger\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*justify-content:\s*center;[^}]*padding-block:\s*0;/u,
    );
    expect(marketplaceCss).toMatch(
      /\.marketplace-scope-tabs\s+\.ui-sliding-tabs-trigger\s*\{\s*height:\s*calc\(var\(--crewbot-control-lg\)\s*-\s*2\s*\*\s*var\(--sliding-tabs-inset\)\);/u,
    );
  });
});

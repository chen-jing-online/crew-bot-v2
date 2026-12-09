import {
  AVATAR_EXPRESSIONS,
  avatarDefaultSeed,
  avatarSeedForFace,
  BUILTIN_AVATAR_SILHOUETTES,
  bloubAvatarProfile,
  CUSTOM_SMOOTH_SILHOUETTES,
  createStaticAvatarSvg,
  FISH_SPECIES,
  FISH_SPECIES_IDS,
  FishAvatarSvg,
  fishAvatarProfile,
  fishColorPalette,
  fishDefaultSeed,
  fishSeedForFace,
  fishSpeciesForSilhouette,
  NEO_CHARM_SILHOUETTES,
  PICKER_AVATAR_SILHOUETTES,
  SMOOTH_ROUNDED_SILHOUETTES,
  SUPPORTED_AVATAR_SILHOUETTES,
  silhouetteForFishSpecies,
} from "@crewbot/ui/bloub-avatar";
import { render } from "@solidjs/web";
import { describe, expect, it } from "vitest";

describe("school fish avatar system", () => {
  it("maps all 10 fish species bijectively with built-in silhouettes and falls back safely for smooth and charm shapes", () => {
    expect(FISH_SPECIES).toHaveLength(10);
    expect(BUILTIN_AVATAR_SILHOUETTES).toHaveLength(10);
    expect(PICKER_AVATAR_SILHOUETTES).toHaveLength(22);
    expect(SUPPORTED_AVATAR_SILHOUETTES).toHaveLength(25);

    for (const species of FISH_SPECIES_IDS) {
      const silhouette = silhouetteForFishSpecies(species);
      expect(BUILTIN_AVATAR_SILHOUETTES).toContain(silhouette);
      expect(SUPPORTED_AVATAR_SILHOUETTES).toContain(silhouette);
      expect(fishSpeciesForSilhouette(silhouette)).toBe(species);
    }

    for (const smooth of [...CUSTOM_SMOOTH_SILHOUETTES, ...SMOOTH_ROUNDED_SILHOUETTES, ...NEO_CHARM_SILHOUETTES]) {
      expect(fishSpeciesForSilhouette(smooth)).toBe("goldfish");
    }
  });

  it("assigns role-matched default fish species to curated school-catalog bots", () => {
    expect(fishAvatarProfile("crewbot-curated-agent-code-review-partner", 215).species).toBe("shark");
    expect(fishAvatarProfile("crewbot-curated-agent-debugging-partner", 30).species).toBe("swordfish");
    expect(fishAvatarProfile("crewbot-curated-agent-pr-shepherd", 55).species).toBe("seahorse");
    expect(fishAvatarProfile("crewbot-curated-agent-project-partner", 150).species).toBe("ray");
    expect(fishAvatarProfile("crewbot-curated-agent-research-analyst", 185).species).toBe("angler");
    expect(fishAvatarProfile("crewbot-curated-agent-customer-support-partner", 0).species).toBe("puffer");
    expect(fishAvatarProfile("crewbot-curated-agent-design-critic", 280).species).toBe("angelfish");
    expect(fishAvatarProfile("crewbot-curated-agent-skill-smith", 185).species).toBe("clownfish");
    expect(fishAvatarProfile("crewbot-curated-agent-chief-of-staff", 30).species).toBe("goldfish");
    expect(fishAvatarProfile("crewbot-curated-agent-dr-eggbot", 245).species).toBe("whale");
  });

  it("allows user-selected face seeds to override curated bot species in both styles", () => {
    const agentId = "crewbot-curated-agent-code-review-partner";
    for (const species of FISH_SPECIES_IDS) {
      const expression = AVATAR_EXPRESSIONS[0] ?? "neutre";
      const sketchSeed = fishSeedForFace(agentId, { species, expression }, "sketch3d");
      const wireSeed = fishSeedForFace(agentId, { species, expression }, "wireframe");

      const sketchProfile = fishAvatarProfile(sketchSeed, 215);
      const wireProfile = fishAvatarProfile(wireSeed, 215);

      expect(sketchProfile.species).toBe(species);
      expect(sketchProfile.expression).toBe(expression);
      expect(sketchProfile.style).toBe("sketch3d");

      expect(wireProfile.species).toBe(species);
      expect(wireProfile.expression).toBe(expression);
      expect(wireProfile.style).toBe("wireframe");
    }
  });

  it("preserves shape and expression across plush, flat, and wireframe styles", () => {
    const agentId = "crewbot-curated-agent-code-review-partner";
    const plushSeed = avatarDefaultSeed(agentId, "plush");
    const flatSeed = avatarDefaultSeed(agentId, "flat");
    const wireSeed = fishDefaultSeed(agentId, "wireframe");

    const plushProfile = bloubAvatarProfile(plushSeed, 215);
    const flatProfile = bloubAvatarProfile(flatSeed, 215);
    const wireProfile = fishAvatarProfile(wireSeed, 215);

    expect(wireProfile.species).toBe("shark");
    expect(flatProfile.shape).toBe(plushProfile.shape);
    expect(flatProfile.expression).toBe(plushProfile.expression);
    expect(wireProfile.shape).toBe(plushProfile.shape);
    expect(wireProfile.expression).toBe(plushProfile.expression);
    expect(wireProfile.style).toBe("wireframe");

    expect(avatarDefaultSeed(agentId, "wireframe")).toBe(wireSeed);
    expect(flatSeed).toContain(":flat:");
    expect(wireSeed).toContain(":wireframe:");
    expect(
      avatarSeedForFace(agentId, {
        shape: silhouetteForFishSpecies("puffer"),
        expression: "heureux",
      }),
    ).toBe(fishSeedForFace(agentId, { species: "puffer", expression: "heureux" }, "sketch3d"));
    expect(bloubAvatarProfile(plushSeed, 215).shape).toBe(silhouetteForFishSpecies("shark"));
  });

  it("derives 2.5D shading and adaptive wireframe tones for light and dark colors", () => {
    const coral = fishColorPalette("#f0604d");
    const navy = fishColorPalette("#1e3a5f");

    expect(coral.fill).toBe("#f0604d");
    expect(coral.extrude).toMatch(/^#[0-9a-f]{6}$/);
    expect(coral.wash).toMatch(/^#[0-9a-f]{6}$/);
    expect(navy.wireDark).not.toBe(navy.fill);
  });

  it("renders all 10 fish species in both sketch3d and wireframe styles", () => {
    for (const species of FISH_SPECIES) {
      for (const avatarStyle of ["sketch3d", "wireframe"] as const) {
        const host = document.createElement("div");
        const dispose = render(
          () => (
            <FishAvatarSvg
              shape={species.silhouette}
              color="#f0604d"
              expression="attentif"
              avatarStyle={avatarStyle}
              paused
            />
          ),
          host,
        );

        const root = host.querySelector("[data-fish-species]");
        expect(root).not.toBeNull();
        expect(root?.getAttribute("data-fish-species")).toBe(species.id);
        expect(root?.getAttribute("data-fish-style")).toBe(avatarStyle);
        expect(root?.querySelectorAll("path").length).toBeGreaterThan(5);
        dispose();
      }
    }
  });

  it("renders all 16 eye expressions and mood overlays cleanly", () => {
    for (const expression of AVATAR_EXPRESSIONS) {
      const host = document.createElement("div");
      const dispose = render(
        () => <FishAvatarSvg shape="cercle" color="#469ce8" expression={expression} avatarStyle="sketch3d" paused />,
        host,
      );
      const eyes = host.querySelector(".fish-avatar-eyes");
      expect(eyes).not.toBeNull();
      expect(eyes?.getAttribute("data-expression")).toBe(expression);
      dispose();
    }

    for (const mood of ["working", "waiting", "failed", "asleep"] as const) {
      const host = document.createElement("div");
      const dispose = render(
        () => <FishAvatarSvg shape="triangle" color="#3eb890" expression="attentif" mood={mood} paused />,
        host,
      );
      const root = host.querySelector("[data-fish-mood]");
      expect(root?.getAttribute("data-fish-mood")).toBe(mood);
      dispose();
    }
  });

  it("exports the still avatar of every earlier seed as a flat BloubBot SVG without raster images", () => {
    const bareSvg = createStaticAvatarSvg("bot-1", 30);
    const flatSvg = createStaticAvatarSvg(avatarDefaultSeed("bot-1", "flat"), 30);
    const wireSeed = fishSeedForFace("bot-1", { species: "angler", expression: "curieux" }, "wireframe");
    const wireSvg = createStaticAvatarSvg(wireSeed, 30);

    for (const svg of [bareSvg, flatSvg, wireSvg]) {
      expect(svg.getAttribute("viewBox")).toBe("-158 -158 316 316");
      expect(svg.querySelectorAll("path").length).toBeGreaterThan(0);
      expect(svg.querySelectorAll("image")).toHaveLength(0);
    }
    // The same seed always draws the same figure.
    const again = createStaticAvatarSvg(wireSeed, null);
    const outlines = (svg: SVGSVGElement) => [...svg.querySelectorAll("path")].map((path) => path.getAttribute("d"));
    expect(outlines(again)).toEqual(outlines(wireSvg));
  });

  it("keeps the wireframe fish lighter than the sketch fish", () => {
    // Wireframe omits farFins, wireExtrudeContours, sketchPass, and hatchTicks to prevent duplicate ghost contours.
    const sketchHost = document.createElement("div");
    const wireHost = document.createElement("div");
    const disposeSketch = render(
      () => <FishAvatarSvg shape="cercle" color="#f0604d" expression="attentif" avatarStyle="sketch3d" paused />,
      sketchHost,
    );
    const disposeWire = render(
      () => <FishAvatarSvg shape="cercle" color="#f0604d" expression="attentif" avatarStyle="wireframe" paused />,
      wireHost,
    );
    expect(wireHost.querySelectorAll("path").length).toBeLessThan(sketchHost.querySelectorAll("path").length);
    disposeSketch();
    disposeWire();
  });
});

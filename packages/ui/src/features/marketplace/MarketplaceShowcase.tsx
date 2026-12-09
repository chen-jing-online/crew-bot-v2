import type { MarketplaceSkillSummary } from "@crewbot/contracts/ipc";
import { ArrowRight, Button, ChevronLeft, ChevronRight, IconButton } from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { formatStarCount } from "./MarketplaceDiscover";
import { SkillMark } from "./MarketplaceParts";

const CAROUSEL_SLIDE_LIMIT = 3;
const AUTOPLAY_INTERVAL_MS = 6000;

/**
 * Returns the catalog skills with real positive star counts, ranked descending by `stars`
 * (with `installs` and `name` as deterministic tie-breakers). Never fabricates scores.
 */
export function topStarredSkills(
  skills: readonly MarketplaceSkillSummary[],
  limit = CAROUSEL_SLIDE_LIMIT,
): MarketplaceSkillSummary[] {
  return skills
    .filter((skill) => typeof skill.stars === "number" && skill.stars > 0)
    .sort(
      (left, right) =>
        (right.stars ?? 0) - (left.stars ?? 0) || right.installs - left.installs || left.name.localeCompare(right.name),
    )
    .slice(0, limit);
}

function prefersReducedMotionQuery(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
}

export interface MarketplaceShowcaseProps {
  /** Catalog skills available in the current view; carousel takes top 3 by real `stars`. */
  skills: readonly MarketplaceSkillSummary[];
  /** Opens the skill detail view for a carousel slide. */
  onOpenSkill: (skill: MarketplaceSkillSummary) => void;
  /** Opens the existing add-skill flow for the "Install your first skill" promo card. */
  onQuickStart?: (() => void) | undefined;
  /** Optional publishing guide URL; the "Publish your own skill" card stays hidden when absent. */
  publishDocsUrl?: string | undefined;
  /** Opens an external URL when a publishing guide link is configured. */
  onOpenUrl?: ((url: string) => void) | undefined;
}

/**
 * Skills Discover showcase: a 2/3-width carousel of the top 3 starred catalog skills paired with
 * a 1/3-width promo card column. Hidden automatically when neither real starred skills nor promo
 * actions are available.
 */
export function MarketplaceShowcase(props: MarketplaceShowcaseProps) {
  const { t } = useText();
  const slides = createMemo(() => topStarredSkills(props.skills, CAROUSEL_SLIDE_LIMIT));
  const [rawIndex, setRawIndex] = createSignal(0);
  const [direction, setDirection] = createSignal<"next" | "prev">("next");
  const [hovered, setHovered] = createSignal(false);
  const [focused, setFocused] = createSignal(false);
  const [reducedMotion, setReducedMotion] = createSignal(prefersReducedMotionQuery()?.matches ?? false);

  onSettled(() => {
    const query = prefersReducedMotionQuery();
    if (!query) return;
    setReducedMotion(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  });

  const activeIndex = () => {
    const count = slides().length;
    return count > 0 ? ((rawIndex() % count) + count) % count : 0;
  };
  const activeSlide = () => slides()[activeIndex()];

  const goTo = (nextIndex: number, nextDirection: "next" | "prev") => {
    const count = slides().length;
    if (count === 0) return;
    setDirection(nextDirection);
    setRawIndex(((nextIndex % count) + count) % count);
  };
  const prevSlide = () => goTo(activeIndex() - 1, "prev");
  const nextSlide = () => goTo(activeIndex() + 1, "next");

  const autoplayActive = () => slides().length > 1 && !hovered() && !focused() && !reducedMotion();

  createEffect(autoplayActive, (running) => {
    if (!running) return;
    const timer = setInterval(() => {
      setDirection("next");
      setRawIndex((current) => current + 1);
    }, AUTOPLAY_INTERVAL_MS);
    return () => clearInterval(timer);
  });

  const hasCarousel = () => slides().length > 0;
  const hasQuickStart = () => props.onQuickStart !== undefined;
  const hasPublishCard = () => Boolean(props.publishDocsUrl && props.onOpenUrl);
  const hasPromoColumn = () => hasQuickStart() || hasPublishCard();

  const handleCarouselKeyDown = (event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("input, textarea, select")) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      prevSlide();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      nextSlide();
    } else if (event.key === "Home") {
      event.preventDefault();
      goTo(0, "prev");
    } else if (event.key === "End") {
      event.preventDefault();
      goTo(slides().length - 1, "next");
    }
  };

  return (
    <Show when={hasCarousel() || hasPromoColumn()}>
      <div class="marketplace-showcase" data-solo={hasCarousel() !== hasPromoColumn() ? "true" : undefined}>
        <Show when={hasCarousel()}>
          <section
            class="marketplace-carousel"
            aria-roledescription={t("marketplace.showcase.carouselRole")}
            aria-label={t("marketplace.showcase.featuredLabel")}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onFocusIn={() => setFocused(true)}
            onFocusOut={(event) => {
              const next = event.relatedTarget;
              if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
                setFocused(false);
              }
            }}
            onKeyDown={handleCarouselKeyDown}
          >
            <Show when={activeSlide()} keyed>
              {(slide) => (
                <article
                  class="marketplace-carousel-slide"
                  data-tone={String(activeIndex() % CAROUSEL_SLIDE_LIMIT)}
                  data-dir={direction()}
                >
                  <div class="marketplace-carousel-copy">
                    <span class="marketplace-carousel-tag">{t("marketplace.skills.featured")}</span>
                    <h2 class="marketplace-carousel-title">{slide.name}</h2>
                    <p class="marketplace-carousel-desc">{slide.tagline ?? slide.description}</p>
                    <div class="marketplace-carousel-actions">
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        class="marketplace-carousel-cta"
                        data-cuelume-tap="navigate"
                        onClick={() => props.onOpenSkill(slide)}
                      >
                        {t("marketplace.showcase.view")}
                      </Button>
                    </div>
                  </div>
                  <div class="marketplace-carousel-visual" aria-hidden="true">
                    <div class="marketplace-carousel-art">
                      <SkillMark skill={slide} size="md" />
                    </div>
                    <span class="marketplace-carousel-chip marketplace-carousel-chip-creator">{slide.creatorName}</span>
                    <span class="marketplace-carousel-chip marketplace-carousel-chip-stars">
                      {`★ ${formatStarCount(slide.stars ?? 0)}`}
                    </span>
                  </div>
                </article>
              )}
            </Show>

            <Show when={slides().length > 1}>
              <div class="marketplace-carousel-controls">
                <div class="marketplace-carousel-dots">
                  <For each={slides()}>
                    {(slide, index) => (
                      <Button
                        type="button"
                        variant="ghost"
                        class="marketplace-carousel-dot"
                        aria-label={t("marketplace.showcase.slideLabel", { index: index() + 1, name: slide.name })}
                        aria-current={activeIndex() === index() ? "true" : undefined}
                        onClick={() => goTo(index(), index() < activeIndex() ? "prev" : "next")}
                      />
                    )}
                  </For>
                </div>
                <div class="marketplace-carousel-arrows">
                  <IconButton
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    class="marketplace-carousel-arrow"
                    label={t("marketplace.showcase.prevSlide")}
                    onClick={prevSlide}
                  >
                    <ChevronLeft aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    class="marketplace-carousel-arrow"
                    label={t("marketplace.showcase.nextSlide")}
                    onClick={nextSlide}
                  >
                    <ChevronRight aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
            </Show>
          </section>
        </Show>

        <Show when={hasPromoColumn()}>
          <div class="marketplace-promo-stack">
            <Show when={props.onQuickStart}>
              {(onQuickStart) => (
                <article class="marketplace-promo-card">
                  <Button
                    type="button"
                    variant="ghost"
                    class="marketplace-hitarea"
                    aria-label={t("marketplace.showcase.firstSkillTitle")}
                    onClick={() => onQuickStart()()}
                  />
                  <span class="marketplace-promo-eyebrow" data-tone="guide">
                    {t("marketplace.showcase.gettingStarted")}
                  </span>
                  <h3 class="marketplace-promo-title">{t("marketplace.showcase.firstSkillTitle")}</h3>
                  <p class="marketplace-promo-desc">{t("marketplace.showcase.firstSkillDesc")}</p>
                  <span class="marketplace-promo-link" aria-hidden="true">
                    <span>{t("marketplace.showcase.firstSkillAction")}</span>
                    <ArrowRight />
                  </span>
                </article>
              )}
            </Show>

            <Show when={props.publishDocsUrl && props.onOpenUrl ? props.publishDocsUrl : undefined}>
              {(url) => (
                <article class="marketplace-promo-card">
                  <Button
                    type="button"
                    variant="ghost"
                    class="marketplace-hitarea"
                    aria-label={t("marketplace.showcase.publishTitle")}
                    onClick={() => props.onOpenUrl?.(url())}
                  />
                  <span class="marketplace-promo-eyebrow">{t("marketplace.showcase.publishTag")}</span>
                  <h3 class="marketplace-promo-title">{t("marketplace.showcase.publishTitle")}</h3>
                  <p class="marketplace-promo-desc">{t("marketplace.showcase.publishDesc")}</p>
                  <span class="marketplace-promo-link" aria-hidden="true">
                    <span>{t("marketplace.showcase.publishAction")}</span>
                    <ArrowRight />
                  </span>
                </article>
              )}
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
}

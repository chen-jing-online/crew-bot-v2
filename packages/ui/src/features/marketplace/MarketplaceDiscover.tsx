import { ArrowRight, Button, IconButton, X } from "@crewbot/ui";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

/** Format GitHub / catalog star counts concisely (e.g. `2.4k`). */
export function formatStarCount(count: number): string {
  if (count >= 1000) {
    const rounded = Math.round((count / 1000) * 10) / 10;
    return `${rounded}k`;
  }
  return String(count);
}

/** Clean dismissible informational tip banner replacing the legacy multi-card hero carousel. */
export function MarketplaceTipBanner(props: {
  title: string;
  description: string;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  dismissLabel: string;
  onDismiss: () => void;
}) {
  return (
    <section class="marketplace-tip-banner" aria-label={props.title}>
      <div class="marketplace-tip-copy">
        <h2 class="marketplace-tip-title">{props.title}</h2>
        <p class="marketplace-tip-description">{props.description}</p>
      </div>
      <div class="marketplace-tip-actions">
        <Show when={props.actionLabel && props.onAction}>
          <Button type="button" variant="outline" size="sm" onClick={() => props.onAction?.()}>
            {props.actionLabel}
          </Button>
        </Show>
        <IconButton
          type="button"
          variant="ghost"
          size="icon-sm"
          label={props.dismissLabel}
          class="marketplace-tip-dismiss"
          onClick={props.onDismiss}
        >
          <X aria-hidden="true" />
        </IconButton>
      </div>
    </section>
  );
}

/** A row of filter chips over a Discover page: "All" and one chip per category that has items. */
export function MarketplaceFilterChips(props: {
  id?: string | undefined;
  label: string;
  allLabel: string;
  options: readonly { id: string; label: string }[];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return (
    <Show when={props.options.length > 1}>
      <fieldset id={props.id} class="marketplace-filter-chips" aria-label={props.label}>
        <Button
          type="button"
          size="sm"
          variant="outline"
          class="marketplace-filter-chip"
          aria-pressed={props.value === null ? "true" : "false"}
          data-cuelume-tap="select"
          onClick={() => props.onChange(null)}
        >
          {props.allLabel}
        </Button>
        <For each={props.options}>
          {(option) => (
            <Button
              type="button"
              size="sm"
              variant="outline"
              class="marketplace-filter-chip"
              aria-pressed={props.value === option.id ? "true" : "false"}
              data-cuelume-tap="select"
              onClick={() => props.onChange(props.value === option.id ? null : option.id)}
            >
              {option.label}
            </Button>
          )}
        </For>
      </fieldset>
    </Show>
  );
}

/** Section header for Discover grids with optional "See all →" trigger. */
export function DiscoverSectionHead(props: {
  titleId?: string | undefined;
  title: string;
  count?: number | undefined;
  seeAllLabel?: string | undefined;
  seeAllAriaLabel?: string | undefined;
  onSeeAll?: (() => void) | undefined;
}) {
  return (
    <div class="marketplace-section-head">
      <h2 id={props.titleId} class="marketplace-section-title">
        {props.title}
        <Show when={props.count !== undefined}>
          <span class="marketplace-section-count">{props.count}</span>
        </Show>
      </h2>
      <Show when={props.onSeeAll && props.seeAllLabel}>
        {(label) => (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="marketplace-see-all"
            data-cuelume-tap="navigate"
            aria-label={props.seeAllAriaLabel ?? label()}
            onClick={props.onSeeAll}
          >
            <span>{label()}</span>
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </Show>
    </div>
  );
}

/**
 * Unified Discover card for skills and connectors: 44px icon on the left; title (with optional
 * verified pill/badge), 2-line description, and bottom row (publisher/stars + small actions) on
 * the right. The whole card is clickable via the hitarea overlay.
 */
export function CompactMarketplaceCard(props: {
  icon: JSX.Element;
  title: string;
  nameMark?: JSX.Element | undefined;
  badge?: string | undefined;
  description: string;
  meta?: string | undefined;
  metaTitle?: string | undefined;
  actions?: JSX.Element | undefined;
  openLabel: string;
  onOpen: () => void;
  class?: string | undefined;
}) {
  return (
    <article class={`marketplace-compact-card${props.class ? ` ${props.class}` : ""}`}>
      <Button
        type="button"
        variant="ghost"
        class="marketplace-hitarea"
        data-cuelume-tap="navigate"
        aria-label={props.openLabel}
        onClick={props.onOpen}
      />
      <div class="marketplace-compact-icon">{props.icon}</div>
      <div class="marketplace-compact-body">
        <div class="marketplace-compact-heading">
          <h3 class="marketplace-compact-title">{props.title}</h3>
          {props.nameMark}
          <Show when={props.badge}>{(badge) => <span class="marketplace-pack-badge">{badge()}</span>}</Show>
        </div>
        <p class="marketplace-compact-desc">{props.description}</p>
        <Show when={props.meta || props.actions}>
          <div class="marketplace-compact-foot">
            <Show when={props.meta}>
              {(meta) => (
                <p class="marketplace-compact-meta" title={props.metaTitle}>
                  {meta()}
                </p>
              )}
            </Show>
            <Show when={props.actions}>{(actions) => <div class="marketplace-compact-actions">{actions()}</div>}</Show>
          </div>
        </Show>
      </div>
    </article>
  );
}

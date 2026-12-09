import { Badge, Heading, Text } from "@crewbot/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const colors = [
  ["Canvas", "--crewbot-bg-canvas"],
  ["Sidebar", "--crewbot-bg-sidebar"],
  ["Card", "--crewbot-bg-card"],
  ["Field", "--crewbot-bg-field"],
  ["Border", "--crewbot-border"],
  ["Primary Button", "--crewbot-primary-btn-bg"],
  ["Brand Accent", "--crewbot-accent"],
  ["User Avatar", "--crewbot-avatar-user"],
  ["Info Foreground", "--crewbot-info-fg"],
  ["Danger", "--crewbot-danger"],
] as const;

const roleTokens = [
  ["Primary btn bg", "--crewbot-primary-btn-bg", "Primary action button, active switch, checked box"],
  ["Primary btn fg", "--crewbot-primary-btn-fg", "Label on primary action button"],
  ["Button bg", "--crewbot-bg-button", "Secondary button surface (no border)"],
  ["Field bg", "--crewbot-bg-field", "Filled input, search field, user message bubble"],
  ["Selected bg", "--crewbot-bg-selected", "Hover and active menu / row selection"],
  ["Focus border", "--crewbot-border-focus", "2px focus-visible outline color"],
] as const;

const infoTokens = [
  ["Info bg", "--crewbot-info-bg", "Subtle info badge surface"],
  ["Info fg", "--crewbot-info-fg", "Info badge foreground text"],
] as const;

const meta = {
  title: "Foundations/Colors",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const SemanticPalette: Story = {
  render: () => (
    <main class="foundation-story">
      <Heading as="h1" size="lg">
        Semantic palette
      </Heading>
      <div class="foundation-story-grid">
        <For each={colors}>{([name, token]) => <Swatch name={name} token={token} />}</For>
      </div>
    </main>
  ),
};

export const Accents: Story = {
  render: () => (
    <main class="foundation-story">
      <section class="foundation-story-section">
        <Heading as="h1" size="lg">
          Monochrome controls
        </Heading>
        <Text tone="muted">
          Monochrome surface, fill and text roles across controls. Brand orange is reserved for logos and avatars.
        </Text>
        <div class="foundation-story-grid">
          <For each={roleTokens}>{([name, token, use]) => <Swatch name={name} token={token} use={use} />}</For>
        </div>
      </section>

      <section class="foundation-story-section">
        <Heading as="h1" size="lg">
          Info &amp; badges
        </Heading>
        <Text tone="muted">Neutral and subtle info chips without decorative accent hues.</Text>
        <div class="foundation-story-grid">
          <For each={infoTokens}>{([name, token, use]) => <Swatch name={name} token={token} use={use} />}</For>
        </div>
      </section>

      <section class="foundation-story-section">
        <Heading as="h1" size="lg">
          In place
        </Heading>
        <Text tone="muted">Badge variants in neutral monochrome plus error red.</Text>
        <div class="foundation-story-row">
          <Badge variant="new">New</Badge>
          <Badge variant="info-light">Beta</Badge>
          <Badge variant="success-light">Connected</Badge>
          <Badge variant="warning-light">Paused</Badge>
          <Badge variant="destructive-light">Failed</Badge>
        </div>
      </section>
    </main>
  ),
};

function Swatch(props: { name: string; token: string; use?: string }): JSX.Element {
  const [card, setCard] = createSignal<HTMLElement>();
  const [resolved, setResolved] = createSignal("");
  // Read the computed value rather than restating it, so the card cannot drift
  // from packages/brand/src/tokens.css the way a hard-coded hex would.
  createEffect(card, (element) => {
    if (element) setResolved(getComputedStyle(element).getPropertyValue(props.token).trim());
  });

  return (
    <article class="foundation-token-card" ref={setCard}>
      <div class="foundation-color-swatch" style={{ "--foundation-color": `var(${props.token})` }} />
      <Text variant="label">{props.name}</Text>
      <Text variant="caption" tone="muted">
        {resolved()}
      </Text>
      <Text variant="caption" tone="muted">
        {props.use ?? props.token}
      </Text>
    </article>
  );
}

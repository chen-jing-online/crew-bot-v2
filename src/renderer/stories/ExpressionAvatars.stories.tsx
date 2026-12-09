import { AppLogo, EXPRESSION_SIZE_TIERS } from "@crewbot/brand";
import { AgentAvatar, EXPRESSION_FACES, ExpressionAvatarSvg } from "@crewbot/ui/features/agents/AgentAvatar";
import { useText } from "@crewbot/ui/text";
import { For } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const SIZE_BOX_CLASSES: ReadonlyMap<number, string> = new Map([
  [18, "expression-story-box-18"],
  [24, "expression-story-box-24"],
  [32, "expression-story-box-32"],
  [48, "expression-story-box-48"],
]);

const SAMPLE_AGENTS: ReadonlyArray<{ label: string; seed: string }> = [
  { label: "Smile (agent)", seed: "chief:expr:smile" },
  { label: "Happy (agent)", seed: "research:expr:happy" },
  { label: "Cat (agent)", seed: "sales:expr:cat" },
  { label: "Star (agent)", seed: "writer:expr:star" },
];

const meta = {
  title: "Agents/ExpressionAvatars",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllSixteenExpressions: Story = {
  render: () => {
    const { t } = useText();
    return (
      <main class="expression-story-stage">
        <div class="expression-story-grid">
          <For each={EXPRESSION_FACES}>
            {(face) => (
              <div class="expression-story-card">
                <ExpressionAvatarSvg face={face} size={48} interactive />
                <span class="expression-story-caption">{t(face.labelKey)}</span>
              </div>
            )}
          </For>
        </div>
      </main>
    );
  },
};

export const LogoAndAvatarSizes: Story = {
  render: () => (
    <main class="expression-story-stage">
      <div class="expression-story-sizes">
        <div class="expression-story-size-row">
          <span class="expression-story-size-header">Component</span>
          <For each={EXPRESSION_SIZE_TIERS}>
            {(tier) => <span class="expression-story-size-header">{`${tier}px`}</span>}
          </For>
        </div>
        <div class="expression-story-size-row">
          <span class="expression-story-size-label">AppLogo</span>
          <For each={EXPRESSION_SIZE_TIERS}>
            {(tier) => (
              <div class="expression-story-size-cell">
                <AppLogo
                  variant="production"
                  size={tier}
                  class={`expression-story-logo ${SIZE_BOX_CLASSES.get(tier) ?? ""}`}
                />
              </div>
            )}
          </For>
        </div>
        <For each={SAMPLE_AGENTS}>
          {(sample) => (
            <div class="expression-story-size-row">
              <span class="expression-story-size-label">{sample.label}</span>
              <For each={EXPRESSION_SIZE_TIERS}>
                {(tier) => (
                  <div class="expression-story-size-cell">
                    <AgentAvatar seed={sample.seed} class={SIZE_BOX_CLASSES.get(tier)} />
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
      </div>
    </main>
  ),
};

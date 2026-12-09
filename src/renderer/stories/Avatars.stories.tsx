import type { AvatarMood } from "@crewbot/brand/bloub-avatar-motion";
import type { AvatarColor, AvatarHue } from "@crewbot/contracts/ipc";
import { Button } from "@crewbot/ui";
import {
  avatarDefaultSeed,
  avatarSeedForFace,
  bloubAvatarProfile,
  FISH_SPECIES,
  NEO_CHARM_SILHOUETTES,
  type NeoCharmSilhouetteId,
  PICKER_AVATAR_SILHOUETTES,
  PICKER_BASIC_SILHOUETTES,
  SMOOTH_ROUNDED_SILHOUETTES,
  type SmoothRoundedSilhouetteId,
} from "@crewbot/ui/bloub-avatar";
import { AgentAvatar, BloubAvatarPicker, randomFlatAvatarFace } from "@crewbot/ui/features/agents/AgentAvatar";
import { TeamPersonAvatar } from "@crewbot/ui/features/team/TeamPersonAvatar";
import type { ExpressionId } from "@norbert_bodziony/bloub";
import { createSignal, createStore, For, Show } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENTS, STORY_PRESENCE } from "./fixtures";

const agentMeta = {
  title: "Identity/AgentAvatar",
  component: AgentAvatar,
  parameters: { layout: "centered" },
} satisfies Meta<typeof AgentAvatar>;

export default agentMeta;
type AgentStory = StoryObj<typeof agentMeta>;

export const Generated: AgentStory = {
  args: { agent: STORY_AGENTS[0], motion: "hover" },
};

export const Thinking: AgentStory = {
  args: { agent: STORY_AGENTS[1], motion: "always", class: "size-12" },
};

export const IndependentMotion: AgentStory = {
  render: () => {
    const [state, setState] = createStore({
      seeds: ["agent-alpha", "agent-beta", "agent-gamma", "agent-delta"],
      updates: 0,
      visible: true,
    });
    return (
      <div class="grid gap-6 p-8">
        <div class="flex gap-3">
          <Button
            onClick={() =>
              setState((draft) => {
                draft.seeds.reverse();
              })
            }
          >
            Reverse agents
          </Button>
          <Button
            onClick={() =>
              setState((draft) => {
                draft.updates += 1;
              })
            }
          >
            Update conversation
          </Button>
          <Button
            onClick={() =>
              setState((draft) => {
                draft.visible = !draft.visible;
              })
            }
          >
            {state.visible ? "Hide avatars" : "Show avatars"}
          </Button>
        </div>
        <p>Conversation updates: {state.updates}</p>
        <Show when={state.visible}>
          <For each={["idle", "always", "hover"] as const}>
            {(motion) => (
              <section class="grid gap-3" aria-label={`${motion} avatars`}>
                <strong>{motion}</strong>
                <div class="flex gap-5">
                  <For each={state.seeds}>
                    {(seed) => (
                      <Button variant="ghost" aria-label={`${motion} ${seed}`}>
                        <AgentAvatar seed={seed} motion={motion} class="size-12" hue={215} />
                        {seed}
                      </Button>
                    )}
                  </For>
                </div>
              </section>
            )}
          </For>
        </Show>
      </div>
    );
  },
};

export const CustomImageFallback: AgentStory = {
  args: { agent: { ...STORY_AGENTS[2], avatarUrl: "mock-avatar://missing" } },
};

const AVATAR_SIZES = [16, 18, 24, 32, 36, 42, 62] as const;
const AVATAR_MOODS = [
  "idle",
  "working",
  "waiting",
  "failed",
  "responded",
  "connecting",
  "asleep",
] as const satisfies readonly AvatarMood[];
const PLUSH_AND_FLAT_SEEDS = ["agent-alpha", "agent-beta", "agent-gamma", "agent-delta", "agent-epsilon"] as const;

/**
 * One seed across every mood and every size, as the app draws a resting avatar.
 *
 * This is the story that proves the point of the mood table: reading down a column, the silhouette
 * is the same in all seven rows and only the face and the plush's felt pieces change. A row that
 * draws a different body is a mood that should map to another plush state.
 */
export const SizesAndMoods: AgentStory = {
  render: () => (
    <div
      class="grid gap-6 p-8"
      style={{ background: "var(--crewbot-bg-canvas)", color: "var(--crewbot-text-primary)" }}
    >
      {AVATAR_MOODS.map((mood) => (
        <section class="grid gap-3" aria-label={`${mood} avatar sizes`}>
          <strong class="text-sm capitalize">{mood}</strong>
          <div class="flex items-end gap-5">
            {AVATAR_SIZES.map((size) => (
              <div class="grid justify-items-center gap-2">
                <AgentAvatar
                  seed="story-avatar"
                  hue={215}
                  mood={mood}
                  motion="hover"
                  style={{ width: `${size}px`, height: `${size}px` }}
                />
                <small style={{ color: "var(--crewbot-text-muted)" }}>{size}</small>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  ),
};

/**
 * The plush above the flat and wireframe avatars for the same seeds and sizes.
 */
export const PlushAndFlat: AgentStory = {
  render: () => (
    <div
      class="grid gap-6 p-8"
      style={{ background: "var(--crewbot-bg-canvas)", color: "var(--crewbot-text-primary)" }}
    >
      {PLUSH_AND_FLAT_SEEDS.map((seed) => {
        const flatSeed = avatarDefaultSeed(seed, "flat");
        const wireSeed = avatarDefaultSeed(seed, "wireframe");
        return (
          <section class="grid gap-3" aria-label={`${seed} plush, flat and wireframe`}>
            <div class="flex items-end gap-5">
              {AVATAR_SIZES.map((size) => (
                <AgentAvatar
                  seed={seed}
                  hue={null}
                  motion="hover"
                  style={{ width: `${size}px`, height: `${size}px` }}
                />
              ))}
            </div>
            <div class="flex items-end gap-5">
              {AVATAR_SIZES.map((size) => (
                <AgentAvatar
                  seed={flatSeed}
                  hue={null}
                  motion="hover"
                  style={{ width: `${size}px`, height: `${size}px` }}
                />
              ))}
            </div>
            <div class="flex items-end gap-5">
              {AVATAR_SIZES.map((size) => (
                <AgentAvatar
                  seed={wireSeed}
                  hue={null}
                  motion="hover"
                  style={{ width: `${size}px`, height: `${size}px` }}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  ),
};

export const FishSpeciesMatrix: AgentStory = {
  render: () => (
    <div
      class="grid gap-6 p-8"
      style={{ background: "var(--crewbot-bg-canvas)", color: "var(--crewbot-text-primary)" }}
    >
      <div class="grid grid-cols-5 gap-6">
        {FISH_SPECIES.map((species) => (
          <div class="grid justify-items-center gap-2">
            <div class="flex items-center gap-3">
              <AgentAvatar
                seed={`story-${species.id}`}
                shape={species.silhouette}
                expression="attentif"
                hue={0}
                motion="hover"
                style={{ width: "56px", height: "56px" }}
              />
              <AgentAvatar
                seed={`story-${species.id}:flat:0`}
                shape={species.silhouette}
                expression="attentif"
                hue={0}
                motion="hover"
                style={{ width: "56px", height: "56px" }}
              />
              <AgentAvatar
                seed={`story-${species.id}:wireframe:0`}
                shape={species.silhouette}
                expression="attentif"
                hue={0}
                motion="hover"
                style={{ width: "56px", height: "56px" }}
              />
            </div>
            <small style={{ color: "var(--crewbot-text-muted)" }}>{species.zhName}</small>
          </div>
        ))}
      </div>
    </div>
  ),
};

/** The live moods as the app renders them: each one plays on the plush face, with no ring or glow. */
export const Moods: AgentStory = {
  render: () => (
    <div class="flex items-center gap-8 p-8">
      {AVATAR_MOODS.map((mood) => (
        <div class="grid justify-items-center gap-3">
          <AgentAvatar seed="story-avatar" hue={215} mood={mood} motion="always" class="size-12" />
          <small style={{ color: "var(--crewbot-text-muted)" }}>{mood}</small>
        </div>
      ))}
    </div>
  ),
};

export const PersonAvatars: AgentStory = {
  render: () => (
    <div class="flex items-center gap-4">
      {STORY_PRESENCE.members.slice(0, 3).map((member) => (
        <TeamPersonAvatar member={member} large />
      ))}
    </div>
  ),
};

const NEO_CHARM_SHOWCASE_ITEMS: ReadonlyArray<{
  shape: NeoCharmSilhouetteId;
  label: string;
  expression: ExpressionId;
  hue: AvatarHue;
}> = [
  { shape: "daruma", label: "daruma · 圆滚达摩", expression: "heureux", hue: 0 },
  { shape: "lantern", label: "lantern · 小灯笼", expression: "excite", hue: 30 },
  { shape: "maneki", label: "maneki · 招财猫耳", expression: "attentif", hue: 185 },
  { shape: "auspicious-cloud", label: "auspicious-cloud · 祥云团", expression: "curieux", hue: 215 },
  { shape: "ingot", label: "ingot · 小元宝", expression: "fier", hue: 55 },
  { shape: "bamboo-sprout", label: "bamboo-sprout · 竹节芽", expression: "neutre", hue: 150 },
  { shape: "koi", label: "koi · 锦鲤尾", expression: "hilare", hue: 320 },
  { shape: "fan", label: "fan · 团扇", expression: "surpris", hue: 280 },
];

const SMOOTH_ROUNDED_SHOWCASE_ITEMS: ReadonlyArray<{
  shape: SmoothRoundedSilhouetteId;
  label: string;
  expression: ExpressionId;
  hue: AvatarHue;
}> = [
  { shape: "clover", label: "clover · 四叶团子", expression: "heureux", hue: 150 },
  { shape: "blossom", label: "blossom · 五瓣柔花", expression: "excite", hue: 320 },
  { shape: "mochi", label: "mochi · 糯米圆拱", expression: "attentif", hue: 30 },
  { shape: "trilobe", label: "trilobe · 软饭团", expression: "curieux", hue: 185 },
  { shape: "scallop", label: "scallop · 柔波徽章", expression: "fier", hue: 215 },
  { shape: "pillow", label: "pillow · 柔云方枕", expression: "neutre", hue: 280 },
  { shape: "shield", label: "shield · 柔圆盾徽", expression: "surpris", hue: 245 },
];

export const AvatarPicker18Shapes: AgentStory = {
  render: () => {
    const [seed, setSeed] = createSignal(avatarSeedForFace("story-agent", { shape: "daruma", expression: "heureux" }));
    const [hue, setHue] = createSignal<AvatarHue | null>(30);
    const [color, setColor] = createSignal<AvatarColor | null>(null);
    const current = () => bloubAvatarProfile(seed(), hue(), color());

    return (
      <div class="p-6" style={{ background: "var(--crewbot-bg-canvas)", color: "var(--crewbot-text-primary)" }}>
        <div class="avatar-editor" style={{ position: "static", width: "336px" }}>
          <BloubAvatarPicker
            seed={seed()}
            hue={hue()}
            color={color()}
            canReset
            onSelectShape={(shape) =>
              setSeed(avatarSeedForFace("story-agent", { shape, expression: current().expression }, "flat"))
            }
            onSelectExpression={(expression) =>
              setSeed(avatarSeedForFace("story-agent", { shape: current().shape, expression }, "flat"))
            }
            onSelectColor={(nextHue, nextColor) => {
              setHue(nextHue);
              setColor(nextColor);
            }}
            onReset={() => {
              setSeed("story-agent");
              setHue(null);
              setColor(null);
            }}
            onRandom={() => {
              const next = randomFlatAvatarFace(current());
              setSeed(avatarSeedForFace("story-agent", next, "flat"));
            }}
          />
        </div>
      </div>
    );
  },
};

export const SmoothShapesShowcase: AgentStory = {
  render: () => (
    <div
      class="grid gap-6 p-8"
      style={{
        background: "var(--crewbot-bg-canvas)",
        color: "var(--crewbot-text-primary)",
        width: "920px",
      }}
    >
      <div class="grid grid-cols-4 gap-6">
        <For each={NEO_CHARM_SHOWCASE_ITEMS}>
          {(item) => {
            const seed = avatarSeedForFace(`showcase-${item.shape}`, {
              shape: item.shape,
              expression: item.expression,
            });
            return (
              <div
                class="grid justify-items-center gap-3 p-4"
                style={{
                  background: "var(--crewbot-bg-surface)",
                  border: "1px solid var(--crewbot-border)",
                  "border-radius": "var(--crewbot-radius-card)",
                }}
              >
                <AgentAvatar seed={seed} hue={item.hue} motion="always" style={{ width: "88px", height: "88px" }} />
                <div class="flex items-end gap-3">
                  <AgentAvatar seed={seed} hue={item.hue} motion="idle" style={{ width: "40px", height: "40px" }} />
                  <AgentAvatar seed={seed} hue={item.hue} motion="idle" style={{ width: "28px", height: "28px" }} />
                  <AgentAvatar seed={seed} hue={item.hue} motion="idle" style={{ width: "22px", height: "22px" }} />
                </div>
                <small style={{ color: "var(--crewbot-text-secondary)" }}>{item.label}</small>
              </div>
            );
          }}
        </For>
      </div>
      <div class="grid grid-cols-4 gap-6">
        <For each={SMOOTH_ROUNDED_SHOWCASE_ITEMS}>
          {(item) => {
            const seed = avatarSeedForFace(`showcase-${item.shape}`, {
              shape: item.shape,
              expression: item.expression,
            });
            return (
              <div
                class="grid justify-items-center gap-3 p-4"
                style={{
                  background: "var(--crewbot-bg-surface)",
                  border: "1px solid var(--crewbot-border)",
                  "border-radius": "var(--crewbot-radius-card)",
                }}
              >
                <AgentAvatar seed={seed} hue={item.hue} motion="always" style={{ width: "88px", height: "88px" }} />
                <div class="flex items-end gap-3">
                  <AgentAvatar seed={seed} hue={item.hue} motion="idle" style={{ width: "40px", height: "40px" }} />
                  <AgentAvatar seed={seed} hue={item.hue} motion="idle" style={{ width: "28px", height: "28px" }} />
                  <AgentAvatar seed={seed} hue={item.hue} motion="idle" style={{ width: "22px", height: "22px" }} />
                </div>
                <small style={{ color: "var(--crewbot-text-secondary)" }}>{item.label}</small>
              </div>
            );
          }}
        </For>
      </div>
      <div class="flex items-center justify-between gap-2">
        <small style={{ color: "var(--crewbot-text-muted)" }}>
          {PICKER_AVATAR_SILHOUETTES.length} curated silhouettes ({NEO_CHARM_SILHOUETTES.length} Neo-Charm +{" "}
          {SMOOTH_ROUNDED_SILHOUETTES.length} rounded classics + {PICKER_BASIC_SILHOUETTES.length} basic)
        </small>
      </div>
    </div>
  ),
};

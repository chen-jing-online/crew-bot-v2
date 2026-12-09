import { z } from "zod";

/**
 * The data of a stick figure avatar. One figure is one JSON file in `./figures`; the brush and pose
 * code reads only these types, so a new figure is data, not code. All points sit in a 100x100 box.
 */

export const STICK_JOINT_KEYS = ["h", "n", "p", "eL", "hL", "eR", "hR", "kL", "fL", "tL", "kR", "fR", "tR"] as const;

export type StickJointKey = (typeof STICK_JOINT_KEYS)[number];

export const STICK_CATEGORIES = ["daily", "work", "music", "sport", "outdoor", "yoga"] as const;

export const STICK_EASES = ["linear", "inOut", "out"] as const;

export const stickPointSchema = z.tuple([z.number(), z.number()]);
export type StickPoint = z.infer<typeof stickPointSchema>;

const jointShape = {
  h: stickPointSchema,
  n: stickPointSchema,
  p: stickPointSchema,
  eL: stickPointSchema,
  hL: stickPointSchema,
  eR: stickPointSchema,
  hR: stickPointSchema,
  kL: stickPointSchema,
  fL: stickPointSchema,
  tL: stickPointSchema,
  kR: stickPointSchema,
  fR: stickPointSchema,
  tR: stickPointSchema,
} satisfies Record<StickJointKey, typeof stickPointSchema>;

/** Every joint, and `r`, the head radius. */
export const stickPoseSchema = z.strictObject({ ...jointShape, r: z.number().positive() });
export type StickPose = z.infer<typeof stickPoseSchema>;

export const stickPropDefSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["line", "loop", "dot"]),
  pts: z.array(stickPointSchema).min(2).optional(),
  c: stickPointSchema.optional(),
  r: z.number().positive().optional(),
  /** Brush width as a multiple of the base width. */
  w: z.number().positive().optional(),
  /** Two Chaikin passes before the brush. */
  smooth: z.boolean().optional(),
  /** How long the stroke takes to reach full width at its start and its end, in viewBox units. */
  taper: z.tuple([z.number().nonnegative(), z.number().nonnegative()]).optional(),
  op: z.number().min(0).max(1).optional(),
  /** The prop moves with this joint wherever a keyframe does not place it. */
  attach: z.enum(STICK_JOINT_KEYS).optional(),
});
export type StickPropDef = z.infer<typeof stickPropDefSchema>;

export const stickPropFrameSchema = z.strictObject({
  pts: z.array(stickPointSchema).min(2).optional(),
  c: stickPointSchema.optional(),
  op: z.number().min(0).max(1).optional(),
  /** Radians, around the attach joint or else the prop's own centre. */
  rot: z.number().optional(),
});
export type StickPropFrame = z.infer<typeof stickPropFrameSchema>;

export const stickKeyframeSchema = z.strictObject({
  t: z.number().min(0).max(1),
  pose: stickPoseSchema.partial().optional(),
  props: z.record(z.string(), stickPropFrameSchema).optional(),
  /** The curve from this keyframe to the next one. */
  ease: z.enum(STICK_EASES).optional(),
});
export type StickKeyframe = z.infer<typeof stickKeyframeSchema>;

const localizedNameSchema = z.strictObject({ zh: z.string().min(1), en: z.string().min(1) });

export const stickActionSchema = z.strictObject({
  id: z.string().min(1),
  name: localizedNameSchema,
  dur: z.number().positive(),
  keyframes: z.array(stickKeyframeSchema).min(2),
});
export type StickAction = z.infer<typeof stickActionSchema>;

export const stickFigureSchema = z.strictObject({
  id: z.string().min(1),
  name: localizedNameSchema,
  category: z.enum(STICK_CATEGORIES),
  seed: z.number().int(),
  rest: stickPoseSchema,
  props: z.array(stickPropDefSchema),
  /** The first action is the figure's signature action. */
  actions: z.tuple([stickActionSchema, stickActionSchema, stickActionSchema]),
});
export type StickFigure = z.infer<typeof stickFigureSchema>;

export const STICK_ACTION_MIN_MS = 1600;
export const STICK_ACTION_MAX_MS = 3000;

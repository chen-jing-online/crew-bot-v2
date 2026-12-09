import {
  STICK_ACTION_MAX_MS,
  STICK_ACTION_MIN_MS,
  STICK_JOINT_KEYS,
  type StickFigure,
  type StickKeyframe,
  type StickPoint,
  type StickPose,
  stickFigureSchema,
} from "./stick-schema";

/** How far a first or last keyframe joint may sit from the resting joint: the JSON keeps two decimals. */
const REST_TOLERANCE = 0.011;

function inBox(point: StickPoint): boolean {
  return point[0] >= 0 && point[0] <= 100 && point[1] >= 0 && point[1] <= 100;
}

function poseDifference(rest: StickPose, pose: StickKeyframe["pose"]): string | null {
  if (!pose) return null;
  if (pose.r !== undefined && Math.abs(pose.r - rest.r) > REST_TOLERANCE) return "r";
  for (const key of STICK_JOINT_KEYS) {
    const a = pose[key];
    if (!a) continue;
    const b = rest[key];
    if (Math.abs(a[0] - b[0]) > REST_TOLERANCE || Math.abs(a[1] - b[1]) > REST_TOLERANCE) return key;
  }
  return null;
}

/** Every rule a figure breaks; empty when it is valid. `input` is the parsed JSON of one figure file. */
export function stickFigureProblems(input: unknown): string[] {
  const parsed = stickFigureSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => `schema: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }
  return figureRuleProblems(parsed.data);
}

function figureRuleProblems(figure: StickFigure): string[] {
  const problems: string[] = [];
  const propLengths = new Map<string, number | null>();
  for (const prop of figure.props) {
    if (propLengths.has(prop.id)) problems.push(`prop ${prop.id}: defined twice`);
    propLengths.set(prop.id, prop.pts?.length ?? null);
    if (prop.kind === "dot" && (!prop.c || prop.r === undefined)) problems.push(`prop ${prop.id}: a dot needs c and r`);
    if (prop.kind !== "dot" && !prop.pts) problems.push(`prop ${prop.id}: a ${prop.kind} needs pts`);
    for (const point of [...(prop.pts ?? []), ...(prop.c ? [prop.c] : [])]) {
      if (!inBox(point)) problems.push(`prop ${prop.id}: point ${point.join(",")} is outside 0..100`);
    }
  }
  for (const key of STICK_JOINT_KEYS) {
    if (!inBox(figure.rest[key])) problems.push(`rest.${key}: point is outside 0..100`);
  }

  const actionIds = new Set<string>();
  figure.actions.forEach((action, actionIndex) => {
    const where = `action ${actionIndex} (${action.id})`;
    if (actionIds.has(action.id)) problems.push(`${where}: id used twice`);
    actionIds.add(action.id);
    if (action.dur < STICK_ACTION_MIN_MS || action.dur > STICK_ACTION_MAX_MS) {
      problems.push(`${where}: dur ${action.dur} is outside ${STICK_ACTION_MIN_MS}..${STICK_ACTION_MAX_MS}`);
    }
    const first = action.keyframes[0];
    const last = action.keyframes[action.keyframes.length - 1];
    if (first?.t !== 0) problems.push(`${where}: the first keyframe must be at t=0`);
    if (last?.t !== 1) problems.push(`${where}: the last keyframe must be at t=1`);
    const firstDifference = poseDifference(figure.rest, first?.pose);
    if (firstDifference) problems.push(`${where}: the first keyframe differs from rest at ${firstDifference}`);
    const lastDifference = poseDifference(figure.rest, last?.pose);
    if (lastDifference) problems.push(`${where}: the last keyframe differs from rest at ${lastDifference}`);

    action.keyframes.forEach((keyframe, frameIndex) => {
      const frame = `${where} keyframe ${frameIndex}`;
      const previous = action.keyframes[frameIndex - 1];
      if (previous && keyframe.t < previous.t) problems.push(`${frame}: t goes backwards`);
      for (const key of STICK_JOINT_KEYS) {
        const point = keyframe.pose?.[key];
        if (point && !inBox(point)) problems.push(`${frame}: ${key} is outside 0..100`);
      }
      for (const [id, prop] of Object.entries(keyframe.props ?? {})) {
        if (!propLengths.has(id)) {
          problems.push(`${frame}: prop ${id} is not defined`);
          continue;
        }
        const length = propLengths.get(id);
        if (prop.pts && length !== null && prop.pts.length !== length) {
          problems.push(`${frame}: prop ${id} has ${prop.pts.length} points, its definition has ${length}`);
        }
        for (const point of [...(prop.pts ?? []), ...(prop.c ? [prop.c] : [])]) {
          if (!inBox(point)) problems.push(`${frame}: prop ${id} point ${point.join(",")} is outside 0..100`);
        }
      }
    });
  });
  return problems;
}

import type { FishSpeciesId } from "@crewbot/brand/fish-avatar";

export interface FishPathLayer {
  readonly d: string;
  readonly fillMode?: "fill" | "wash" | "extrude" | "paper" | "none";
  readonly role?: "tail" | "fin" | "body" | "extrude" | "accent";
}

export interface FishEyePlacement {
  readonly near: { readonly x: number; readonly y: number; readonly scale?: number };
  readonly far: { readonly x: number; readonly y: number; readonly scaleX?: number; readonly scaleY?: number };
}

export interface FishShapeGeometry {
  readonly id: FishSpeciesId;
  /** Far-side fins/tail rendered behind the body and extruded rim. */
  readonly farFins: readonly FishPathLayer[];
  /** Near-side tail & dorsal fins rendered behind the main body seam. */
  readonly backNearFins: readonly FishPathLayer[];
  /** 2.5D extruded thickness walls (spine + belly depth bands). */
  readonly extrudeWalls: readonly string[];
  /** Wireframe-mode outer extruded contour lines (open strokes). */
  readonly wireExtrudeContours: readonly string[];
  /** Main foreground body silhouette. */
  readonly body: string;
  /** Optional saddle/belly patches drawn on the body surface (e.g. clownfish bands, whale belly, angler lure). */
  readonly bodyPatches?: readonly FishPathLayer[];
  /** Soft watercolor upper highlight shape (sketch3d only). */
  readonly bodyHighlight: string;
  /** Subtle second-pass hand-drawn contour stroke (32px+). */
  readonly sketchPass: string;
  /** Pencil hatching ticks on 2.5D depth faces (full size). */
  readonly hatchTicks: readonly string[];
  /** Simplified hatching ticks for <= 28px sidebar icons. */
  readonly smallHatchTicks: readonly string[];
  /** 3D cross-section latitude curves for wireframe mode (full size). */
  readonly wireRibs: readonly string[];
  /** Simplified 3D cross-section curve for <= 28px wireframe icons. */
  readonly smallWireRibs: readonly string[];
  /** Primary interior marks (gill arch, mouth, major stripes) shown at all sizes. */
  readonly coreMarks: readonly string[];
  /** Fine interior marks (fin rays, gill ticks) shown above 28px. */
  readonly detailMarks: readonly string[];
  /** Foreground pectoral fin(s) overlapping the body. */
  readonly frontNearFins: readonly FishPathLayer[];
  /** 3/4 perspective near and far eye coordinates. */
  readonly eyes: FishEyePlacement;
  /** Pivot points for tail sway, pectoral fin flutter, and mouth bubbles. */
  readonly tailPivot: { readonly x: number; readonly y: number };
  readonly finPivot: { readonly x: number; readonly y: number };
  readonly bubbleOrigin: { readonly x: number; readonly y: number };
}

export const FISH_SHAPE_BY_ID: Readonly<Record<FishSpeciesId, FishShapeGeometry>> = {
  // 1. 圆润金鱼 (Goldfish)
  goldfish: {
    id: "goldfish",
    farFins: [
      { d: "M 31 48 C 21 38, 10.5 40.5, 10 49.5 C 9.5 57.5, 20 59.5, 30 54.5 Z", fillMode: "extrude", role: "tail" },
      { d: "M 42 30.5 C 39 17.5, 48.5 11.5, 59 15.5 C 63 17.2, 65 22, 63 26", fillMode: "extrude", role: "fin" },
      { d: "M 73 68 C 71 76.5, 62.5 78.5, 60.5 72.5 C 59.5 69, 65.5 67, 72 67 Z", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      { d: "M 31.5 54.5 C 23 62, 12.5 72.5, 15 78.5 C 18 83.5, 27.5 72, 32.5 58.5 Z", fillMode: "wash", role: "tail" },
      { d: "M 31 48.5 C 23.5 34.5, 12 27.5, 8.5 34 C 6 39.2, 14.5 48, 29.5 51.8 Z", fillMode: "fill", role: "tail" },
      { d: "M 47 29.5 C 45 18.5, 54 13.5, 63 17 C 68 19, 69 25.5, 65.5 29.5", fillMode: "wash", role: "fin" },
    ],
    extrudeWalls: [
      "M 81.5 39 C 74.5 26, 59.5 20.5, 44.5 23.5 C 34 25.8, 27.5 34.5, 26 45.5 L 31.5 48 C 35.5 37, 45 29.5, 58.5 29 C 69.5 28.8, 77 33, 81.5 39 Z",
      "M 31.5 57.5 C 36.5 69.5, 51 77.5, 67.5 75 C 77 73, 83 66.5, 85.5 58 C 81.5 65, 74 69.5, 64.5 70.5 C 50 72, 38.5 66.5, 33.5 56 Z",
    ],
    wireExtrudeContours: [
      "M 81.5 39 C 74.5 26, 59.5 20.5, 44.5 23.5 C 34 25.8, 27.5 34.5, 26 45.5",
      "M 31.5 57.5 C 36.5 69.5, 51 77.5, 67.5 75 C 77 73, 83 66.5, 85.5 58",
    ],
    body: "M 87 51 C 87 38, 75 28.5, 58.5 29 C 44 29.5, 34.5 38, 30 47.5 C 29 50, 29 53.5, 30.8 56.8 C 37 67, 50.5 72, 65.5 70.5 C 78.5 69, 87 61, 87 51 Z",
    bodyHighlight:
      "M 78.5 40 C 71.5 33.5, 58 32, 46.5 34.5 C 43.5 35.2, 42.5 37.5, 45.5 38.2 C 56 36.8, 67.5 38.2, 75.5 43.2 C 78 44.8, 80.2 42.2, 78.5 40 Z",
    sketchPass: "M 86.2 52 C 85.4 39.2, 74 29.5, 58.5 29.8 C 46 30.2, 37.5 36.2, 33 43.2",
    hatchTicks: [
      "M 36.5 61.5 L 33.5 66",
      "M 42.5 65.5 L 39.8 70.5",
      "M 49 68.5 L 46.8 73.5",
      "M 56 70 L 54.5 74.8",
      "M 63 70.2 L 62 74.5",
      "M 35 33.5 L 31.8 30.2",
      "M 42.5 28.5 L 39.8 24.8",
      "M 51 25.5 L 49.2 21.8",
      "M 60 24.8 L 59 21.2",
    ],
    smallHatchTicks: ["M 40 64 L 37.5 68.5", "M 49 68.5 L 47 73", "M 58.5 70 L 57.2 74.2"],
    wireRibs: [
      "M 42 25.5 C 35.5 40, 35.5 57, 42.5 71.5",
      "M 54.5 23.5 C 48.5 39.5, 48.5 59, 55.5 74.5",
      "M 70 28.5 C 74.5 42, 74.5 59, 69 72",
    ],
    smallWireRibs: ["M 47 24.5 C 40 39.5, 40 58, 47.5 73"],
    coreMarks: ["M 64.2 41.5 C 61.2 47.8, 61.5 53.8, 65.2 57.8", "M 79.5 57 Q 83.2 59 85.6 55.8"],
    detailMarks: [
      "M 61.5 48.8 L 59.2 49.8 M 62 52.8 L 59.5 53.9",
      "M 27.5 47 C 21 43, 16 39, 13 36.2 M 27 49.5 C 21 47, 15.5 44.5, 12.5 43",
      "M 28.5 57.5 C 23 62.5, 18 69, 16.5 73.2 M 30 58.5 C 26 64.5, 22.5 70, 21 74.5",
      "M 55 27.5 C 54 22.8, 55 19.2, 56.5 17.2 M 60 28 C 60 23.8, 61 20.5, 62.5 18.8",
      "M 59 61.5 C 55 63.8, 51.5 66.8, 49.5 69.2 M 60.5 63.8 C 57.5 66.2, 54.5 69.2, 53 71.2",
    ],
    frontNearFins: [
      {
        d: "M 61 57.8 C 52 56.8, 44.5 64.5, 47 72 C 49 78, 60.5 73, 64 62.8 C 64.5 60, 63 58.2, 61 57.8 Z",
        fillMode: "wash",
        role: "fin",
      },
    ],
    eyes: {
      near: { x: 71.8, y: 45.2 },
      far: { x: 82.0, y: 41.6 },
    },
    tailPivot: { x: 31, y: 52 },
    finPivot: { x: 61, y: 59 },
    bubbleOrigin: { x: 89, y: 48 },
  },

  // 2. 鼓肚河豚 (Pufferfish)
  puffer: {
    id: "puffer",
    farFins: [
      { d: "M 30 48 C 21 41, 14 43, 14 51 C 14 58, 21 60, 30 55 Z", fillMode: "extrude", role: "tail" },
      { d: "M 45 27 C 44 18, 50 15, 56 19 C 58 21, 58 24, 56 26", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      { d: "M 31 47 C 21 38, 12 42, 12.5 52 C 13 62, 22 65, 31 56 Z", fillMode: "wash", role: "tail" },
      { d: "M 48 26.5 C 47 17.5, 55 15, 60 20 C 62 22.5, 61 26, 58 27.5", fillMode: "wash", role: "fin" },
    ],
    extrudeWalls: [
      "M 80 35 C 72 21, 54 17, 40 24 C 31 29, 26 38, 26 48 L 31 49 C 32 36, 42 26, 58 25 C 69 25, 76 29, 80 35 Z",
      "M 31 57 C 35 72, 50 82, 68 79 C 79 77, 86 68, 87 57 C 83 66, 74 73, 62 74 C 46 75, 35 67, 32 55 Z",
    ],
    wireExtrudeContours: [
      "M 80 35 C 72 21, 54 17, 40 24 C 31 29, 26 38, 26 48",
      "M 31 57 C 35 72, 50 82, 68 79 C 79 77, 86 68, 87 57",
    ],
    body: "M 88 51 C 88 34.5, 74.5 24.5, 58 25 C 41.5 25.5, 30.5 36.5, 30.5 51 C 30.5 65.5, 42.5 75, 59.5 74.5 C 76 74, 88 65, 88 51 Z",
    bodyPatches: [
      {
        d: "M 36 59 C 44 55, 68 55, 84 61 C 79 70, 68 74.2, 57 74.2 C 45 74.2, 38 68, 36 59 Z",
        fillMode: "wash",
        role: "accent",
      },
    ],
    bodyHighlight:
      "M 77 37 C 70 30, 56 28.5, 45 32.5 C 42 33.8, 42 36, 45 36.5 C 55 34.5, 67 35.5, 75 40.5 C 77.5 42, 79 39, 77 37 Z",
    sketchPass: "M 87 51 C 87 35.5, 74 26, 58 26.2 C 44 26.5, 33.5 35.5, 32 48",
    hatchTicks: [
      "M 37 64 L 34 69",
      "M 44 70 L 41.5 75.5",
      "M 52 73.5 L 50.5 79",
      "M 60.5 74.5 L 60 80",
      "M 69 73.5 L 69.5 78.5",
      "M 35 32 L 31.5 28.5",
      "M 43 26 L 40.5 22",
    ],
    smallHatchTicks: ["M 41 68 L 38 73", "M 52 73 L 50.5 78.5", "M 64 74 L 64 79"],
    wireRibs: ["M 45 22 C 37 38, 37 62, 46 77", "M 60 21 C 53 38, 53 63, 61 78.5", "M 73 27 C 78 41, 78 61, 72 75"],
    smallWireRibs: ["M 52 22 C 44 39, 44 62, 53 77"],
    coreMarks: [
      // Spikes around silhouette + cute round cheeks & mouth
      "M 41 25 L 38 19 L 44 23.5",
      "M 67 24.5 L 69 18.5 L 72 25.5",
      "M 36 66 L 31.5 71 L 39 69.5",
      "M 53 74.5 L 51.5 81 L 57 75",
      "M 69 73 L 71 79.5 L 74 71.5",
      "M 63 43 C 60.5 48, 60.8 53, 64 56.5",
      "M 79.5 55.5 C 81.5 53.5, 84 53.5, 85.5 55.5",
    ],
    detailMarks: ["M 47 38 L 44.5 35.5 M 53 43 L 50.5 40.5 M 45 50 L 42.5 48", "M 27 49 L 17 46 M 27 53 L 17 56"],
    frontNearFins: [
      { d: "M 59 55 C 51 54.5, 45.5 60.5, 48 66.5 C 50 71, 59 67.5, 61.5 59.5 Z", fillMode: "wash", role: "fin" },
    ],
    eyes: {
      near: { x: 70.5, y: 44.0, scale: 1.08 },
      far: { x: 81.2, y: 40.5, scaleX: 0.95, scaleY: 1.05 },
    },
    tailPivot: { x: 31, y: 52 },
    finPivot: { x: 59, y: 58 },
    bubbleOrigin: { x: 90, y: 49 },
  },

  // 3. 流线鲨鱼 (Shark)
  shark: {
    id: "shark",
    farFins: [
      { d: "M 26 48 C 18 35, 11 31, 10 37 C 9 43, 16 48, 24 51 Z", fillMode: "extrude", role: "tail" },
      { d: "M 45 32 L 39 14 C 46 14, 53 21, 56 30 Z", fillMode: "extrude", role: "fin" },
      { d: "M 70 63 L 64 75 C 60 74, 60 68, 64 63 Z", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      {
        d: "M 27 49 C 19 34, 11 26, 8.5 32 C 6.5 37, 15 47, 22 52 C 15 57, 9 66, 12 71 C 15 75, 22 65, 28 55 Z",
        fillMode: "fill",
        role: "tail",
      },
      { d: "M 48 31.5 C 46 20, 43 12, 41.5 11.5 C 51 12.5, 59 20.5, 62 31 Z", fillMode: "fill", role: "fin" },
    ],
    extrudeWalls: [
      "M 86 44 C 76 32, 60 26.5, 43 28.5 C 33 30, 25 36, 22 45 L 27 49 C 32 39, 43 32.5, 59 31.5 C 72 31, 81 36, 86 44 Z",
      "M 27 55.5 C 35 65, 50 70, 68 68 C 78 66.5, 86 61, 90 53 C 85 59, 76 63.5, 65 64.5 C 49 65.5, 36 61.5, 29 53.5 Z",
    ],
    wireExtrudeContours: [
      "M 86 44 C 76 32, 60 26.5, 43 28.5 C 33 30, 25 36, 22 45",
      "M 27 55.5 C 35 65, 50 70, 68 68 C 78 66.5, 86 61, 90 53",
    ],
    body: "M 92 50 C 87 38, 74 31, 58 31.5 C 42 32, 31 39.5, 26 49.5 C 25 51.5, 25.5 53.5, 27.5 55 C 36 62.5, 50 66, 66 64.5 C 79 63, 88.5 57.5, 92 50 Z",
    bodyPatches: [
      {
        d: "M 32 54.5 C 45 52, 68 51.5, 87 55.5 C 82 61, 73 64, 63 64.5 C 49 65.2, 38 61.5, 32 54.5 Z",
        fillMode: "wash",
        role: "accent",
      },
    ],
    bodyHighlight:
      "M 82 43 C 73 36.5, 58 34.5, 44 37 C 41 37.6, 41 39.8, 44 40.2 C 56 38.8, 70 40, 79 45.5 C 81.5 47, 83.5 44.5, 82 43 Z",
    sketchPass: "M 90.5 50.5 C 85.5 39, 73 32.2, 58 32.5 C 45 32.8, 35 38.2, 29 45.5",
    hatchTicks: [
      "M 35 58 L 32.5 62.5",
      "M 43 61.5 L 41 66",
      "M 51.5 63.8 L 50 68.5",
      "M 60 64.5 L 59 69",
      "M 35 34.5 L 32 30.8",
      "M 43 31.5 L 40.5 27.8",
    ],
    smallHatchTicks: ["M 41 60.5 L 39 65", "M 52 63.5 L 50.5 68"],
    wireRibs: ["M 41 29 C 35 41, 35 55, 42 66.5", "M 57 27.5 C 51 41, 51 57, 58 68.5", "M 71 31 C 75 43, 75 57, 70 67"],
    smallWireRibs: ["M 50 28 C 44 41, 44 56, 51 67.5"],
    coreMarks: [
      // Iconic 3 shark gill slits + crisp smirk
      "M 61 42.5 L 59 52",
      "M 64.5 43 L 62.5 52",
      "M 68 43.8 L 66.2 51.8",
      "M 76 55.5 C 80 54, 84 54.5, 87 56.5",
    ],
    detailMarks: ["M 78 55.2 L 79.5 57.5 M 82 55 L 83.2 57.2"],
    frontNearFins: [
      { d: "M 58 55.5 C 50 57, 42 66, 40 75 C 48 74, 57 67, 61.5 57.5 Z", fillMode: "fill", role: "fin" },
    ],
    eyes: {
      near: { x: 75.5, y: 44.5 },
      far: { x: 84.5, y: 41.5 },
    },
    tailPivot: { x: 27, y: 52 },
    finPivot: { x: 58, y: 57 },
    bubbleOrigin: { x: 92, y: 46 },
  },

  // 4. 宽翼鳐鱼 (Manta Ray)
  ray: {
    id: "ray",
    farFins: [
      // Far upper-left wing shifted into depth
      { d: "M 48 35 C 39 21, 26 12, 20 15 C 17 17, 25 29, 34 40 Z", fillMode: "extrude", role: "fin" },
      // Far cephalic horn
      { d: "M 79 34 C 85 31, 90 32, 89 36 C 88 39, 82 39, 77 38 Z", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      // Whip tail sweeping back-left
      { d: "M 30 53 C 21 58, 13 65, 8 73 C 14 68, 23 62, 32 56 Z", fillMode: "extrude", role: "tail" },
      // Upper wing main surface
      { d: "M 53 34 C 44 20, 31 12, 24 15.5 C 21 17.5, 28 30, 36 42 Z", fillMode: "wash", role: "fin" },
    ],
    extrudeWalls: [
      "M 84 40 C 74 28, 57 25, 41 31 C 32 34.5, 26 41, 25 49 L 30 51 C 33 42, 43 35, 58 33.5 C 70 32.5, 79 35.5, 84 40 Z",
      "M 29 55 C 36 65, 47 76, 54 83 L 58 79 C 52 71, 41 61, 32 52 Z",
    ],
    wireExtrudeContours: ["M 84 40 C 74 28, 57 25, 41 31 C 32 34.5, 26 41, 25 49", "M 29 55 C 36 65, 47 76, 54 83"],
    body: "M 88 47 C 86 36, 73 31, 57 33 C 42 35, 32 42, 29 51 C 28 54, 30 57, 34 60 C 42 67, 50 76, 56 82 C 62 74, 67 64, 73 59 C 82 56, 89 52, 88 47 Z",
    bodyHighlight:
      "M 78 41 C 69 36, 56 36, 44 40 C 41 41, 41 43.5, 44 43.5 C 55 41, 67 41.5, 76 45 C 78.5 46, 80 43, 78 41 Z",
    sketchPass: "M 87 47.5 C 84 37.5, 72 32.5, 57 34.2 C 44 35.8, 35 41.8, 31 49.5",
    hatchTicks: [
      "M 37 61 L 34 65",
      "M 43 67 L 40 71",
      "M 49 73.5 L 46 77.5",
      "M 35 36.5 L 32 33",
      "M 44 32.5 L 41.5 28.8",
      "M 54 30.2 L 52.5 26.5",
    ],
    smallHatchTicks: ["M 39 63 L 36 67", "M 47 71 L 44 75"],
    wireRibs: ["M 38 35 C 43 48, 49 62, 56 76", "M 51 31 C 55 44, 61 57, 67 67", "M 66 32 C 71 42, 73 51, 74 59"],
    smallWireRibs: ["M 45 33 C 50 47, 56 61, 62 72"],
    coreMarks: ["M 76 51.5 Q 81 54.5 85 51", "M 56 48 C 52 51, 49 55, 48 59"],
    detailMarks: ["M 52 46 L 48 48 M 50 50 L 46 52", "M 45 29 C 39 24, 33 20, 28 18", "M 58 63 C 56 69, 55 74, 55 78"],
    frontNearFins: [
      // Near cephalic lobe
      { d: "M 77 54 C 82 57, 88 56, 88 52 C 88 49, 82 50, 77 52 Z", fillMode: "wash", role: "fin" },
    ],
    eyes: {
      near: { x: 71.0, y: 45.5 },
      far: { x: 80.5, y: 39.0 },
    },
    tailPivot: { x: 30, y: 54 },
    finPivot: { x: 56, y: 66 },
    bubbleOrigin: { x: 90, y: 45 },
  },

  // 5. 提灯安康鱼 (Anglerfish)
  angler: {
    id: "angler",
    farFins: [
      { d: "M 28 52 C 19 44, 11 46, 11 54 C 11 61, 19 63, 28 58 Z", fillMode: "extrude", role: "tail" },
      { d: "M 42 34 C 39 25, 45 21, 51 26 C 53 28, 53 31, 51 33", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      { d: "M 29 51 C 19 42, 10 46, 10.5 55.5 C 11 65, 20 67, 29.5 59 Z", fillMode: "wash", role: "tail" },
      // Dorsal spines
      { d: "M 45 33 C 43 24, 50 21, 56 27 C 58 29, 57 32, 55 33.5", fillMode: "wash", role: "fin" },
    ],
    extrudeWalls: [
      "M 78 38 C 70 26, 54 23, 40 29 C 31 33, 25 41, 25 51 L 30 52 C 31 41, 41 32, 56 31 C 67 31, 74 34, 78 38 Z",
      "M 30 60 C 35 73, 50 81, 69 78 C 80 76, 87 69, 88 59 C 83 67, 74 72, 62 73 C 46 74, 35 68, 31 58 Z",
    ],
    wireExtrudeContours: [
      "M 78 38 C 70 26, 54 23, 40 29 C 31 33, 25 41, 25 51",
      "M 30 60 C 35 73, 50 81, 69 78 C 80 76, 87 69, 88 59",
    ],
    body: "M 87 54 C 87 39, 74 30.5, 57 31 C 41 31.5, 30 41, 29.5 54 C 29 67, 41.5 75, 59 74 C 76 73, 87 66, 87 54 Z",
    bodyPatches: [
      // Glowing angler lantern bulb at tip of stalk!
      { d: "M 92.5 25 A 5.2 5.2 0 1 1 82.1 25 A 5.2 5.2 0 1 1 92.5 25 Z", fillMode: "wash", role: "accent" },
    ],
    bodyHighlight:
      "M 75 41 C 68 35.5, 55 34.5, 44 38 C 41 39, 41 41.5, 44 41.8 C 54 39.8, 66 40.5, 73 44.5 C 75.5 46, 77 43, 75 41 Z",
    sketchPass: "M 86 54 C 85.5 40, 73 32, 57 32.2 C 43 32.5, 33 41, 31 52",
    hatchTicks: [
      "M 36 65 L 33 70",
      "M 43 70.5 L 40.5 76",
      "M 51.5 73.5 L 50 79",
      "M 60 74 L 59.5 79.5",
      "M 68.5 73 L 69 78",
      "M 34 36 L 31 32.5",
      "M 42 31 L 39.5 27",
    ],
    smallHatchTicks: ["M 40 68 L 37.5 73", "M 52 73.5 L 50.5 78.5", "M 64 73.5 L 64 78.5"],
    wireRibs: ["M 44 28 C 36 42, 36 63, 45 76.5", "M 59 27 C 52 42, 52 64, 60 77.5"],
    smallWireRibs: ["M 51 27.5 C 44 42, 44 63, 52 77"],
    coreMarks: [
      // Arching fishing rod stalk (illicium) from forehead to lantern bulb
      "M 62 31.5 C 63 16, 79 11, 86.5 20",
      // Lantern bulb outline so it also shows in wireframe mode
      "M 92.5 25 A 5.2 5.2 0 1 1 82.1 25 A 5.2 5.2 0 1 1 92.5 25 Z",
      // Cute toothy underbite mouth + 2 little fangs
      "M 72 60 C 77 62.5, 83 61, 86.5 57.5",
      "M 76 61 L 77.5 57.5 L 79.5 61.2",
      "M 81.5 60.5 L 83 57 L 84.8 59.5",
      "M 61 46 C 58.5 51, 59 56, 62 59.5",
    ],
    detailMarks: [
      // Lantern glow rays
      "M 87.3 16.5 L 87.3 13.8 M 94.8 21.5 L 97.2 20 M 95 28.5 L 97.5 30",
      "M 25 53 L 15 50 M 25 56.5 L 15 59",
    ],
    frontNearFins: [
      { d: "M 57 58 C 49 58, 44 64, 46.5 70 C 48.5 74.5, 57 70.5, 59.5 62.5 Z", fillMode: "wash", role: "fin" },
    ],
    eyes: {
      near: { x: 70.5, y: 46.5, scale: 1.05 },
      far: { x: 80.5, y: 43.2 },
    },
    tailPivot: { x: 29, y: 55 },
    finPivot: { x: 57, y: 61 },
    bubbleOrigin: { x: 92, y: 50 },
  },

  // 6. 长吻剑鱼 (Swordfish)
  swordfish: {
    id: "swordfish",
    farFins: [
      { d: "M 22 49 C 14 37, 8 33, 7 39 C 6 44, 13 48, 20 51 Z", fillMode: "extrude", role: "tail" },
      { d: "M 38 33 C 35 18, 41 12, 48 16 C 50 18, 50 25, 48 31", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      // Forked V-tail
      {
        d: "M 23 50 C 15 36, 8 29, 6 35 C 4.5 40, 13 48, 19 52.5 C 13 57, 6 65, 9 70 C 12 74, 19 64, 24 55 Z",
        fillMode: "fill",
        role: "tail",
      },
      // High swept sail dorsal fin
      { d: "M 40 32.5 C 38 17, 45 11, 55 15.5 C 58 18, 58 26, 55 32", fillMode: "wash", role: "fin" },
    ],
    extrudeWalls: [
      "M 76 42 C 67 31, 52 27, 36 30 C 27 32, 21 38, 19 46 L 24 49.5 C 28 40, 38 34, 53 33 C 64 32.5, 71 36, 76 42 Z",
      "M 24 55.5 C 31 64.5, 45 69.5, 61 67.5 C 70 66, 77 61, 80 54 C 75 59.5, 67 63, 57 64 C 43 65, 32 61, 26 53.5 Z",
    ],
    wireExtrudeContours: [
      "M 76 42 C 67 31, 52 27, 36 30 C 27 32, 21 38, 19 46",
      "M 24 55.5 C 31 64.5, 45 69.5, 61 67.5 C 70 66, 77 61, 80 54",
    ],
    // Streamlined body + long pointed sword rostrum reaching x=96!
    body: "M 77 45 L 96 47.5 L 78 52.5 C 74 60.5, 64 65, 52 64.5 C 38 64, 28 59.5, 22.5 52.5 C 21.5 51, 21.5 49, 23 47.5 C 28 38.5, 39 33, 53 33 C 65 33, 73.5 38, 77 45 Z",
    bodyHighlight:
      "M 71 42 C 63 37, 50 36, 38 38.5 C 35 39.2, 35 41.2, 38 41.5 C 49 40, 61 40.5, 69 44.5 C 71 45.5, 72.5 43.2, 71 42 Z",
    sketchPass: "M 76 45.5 L 94 47.5 M 75 43 C 66 35, 52 33.8, 39 36",
    hatchTicks: [
      "M 31 58 L 28.5 62",
      "M 39 61.5 L 37 66",
      "M 47.5 63.8 L 46 68",
      "M 56 64.2 L 55 68.5",
      "M 31 35 L 28 31.5",
      "M 39 32 L 36.5 28.5",
    ],
    smallHatchTicks: ["M 36 60.5 L 34 65", "M 48 63.5 L 46.5 68"],
    wireRibs: [
      "M 36 30 C 31 41, 31 55, 37 65.5",
      "M 51 28.5 C 46 41, 46 57, 52 67.5",
      "M 64 31.5 C 68 42, 68 56, 63 65.5",
    ],
    smallWireRibs: ["M 45 29 C 40 41, 40 56, 46 66.5"],
    coreMarks: ["M 57 42 C 54.5 47, 55 52.5, 58 56", "M 70 53.5 L 77 52.5"],
    detailMarks: [
      "M 45 31 C 44 24, 45 19, 47 16 M 50 31.5 C 50 25, 51 20, 53 17.5",
      "M 54 48 L 51.5 49 M 54.5 51.5 L 52 52.5",
    ],
    frontNearFins: [
      { d: "M 52 55.5 C 45 57.5, 39 65, 38 72.5 C 44 71, 51 65, 55 57 Z", fillMode: "wash", role: "fin" },
    ],
    eyes: {
      near: { x: 66.5, y: 45.5 },
      far: { x: 74.2, y: 42.5 },
    },
    tailPivot: { x: 23, y: 51 },
    finPivot: { x: 52, y: 57 },
    bubbleOrigin: { x: 89, y: 41 },
  },

  // 7. 卷尾海马 (Seahorse)
  seahorse: {
    id: "seahorse",
    farFins: [
      // Back fan dorsal fin on left spine
      { d: "M 36 46 C 25 43, 20 47, 22 55 C 24 61, 30 61, 37 57 Z", fillMode: "extrude", role: "fin" },
      // Far head ear fin
      { d: "M 45 26 C 39 24, 37 28, 41 31", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      // Near fluttering dorsal fin on mid-back
      { d: "M 38 47 C 27 44, 22 49, 24 57 C 26 63, 33 63, 39 58 Z", fillMode: "wash", role: "fin" },
      // Coronet crown crests on top of head
      { d: "M 49 21 L 47 13 L 54 18 L 58 12 L 62 19.5", fillMode: "wash", role: "fin" },
    ],
    extrudeWalls: [
      // Left-back 2.5D extruded spine & curled tail outer rim
      "M 52 19 C 42 20, 36 28, 39 38 C 41 44, 34 50, 34 60 C 34 70, 41 76, 40 83 C 39 88, 46 91, 52 89 L 52 85 C 46 86, 44 83, 45 79 C 46 72, 39 67, 39 59 C 39 50, 46 44, 44 37 C 42 29, 46 23, 52 22 Z",
    ],
    wireExtrudeContours: [
      "M 52 19 C 42 20, 36 28, 39 38 C 41 44, 34 50, 34 60 C 34 70, 41 76, 40 83 C 39 88, 46 91, 52 89",
    ],
    // Upright S-curve seahorse body + trumpet snout + spiral curled tail
    body: "M 64 21 C 53 18, 43 24, 44 35 C 45 42, 39 48, 39 58 C 39 68, 46 74, 45 81 C 44 86, 50 90, 57 88 C 63 86, 65 79, 60 75 C 56 72, 51 75, 53 80 C 54 82, 57 81, 57 79 C 56 76, 52 72, 56 68 C 64 63, 68 54, 64 45 C 61 40, 61 36, 66 36 L 79 37.5 C 81 37.5, 82 32, 79 31.5 L 68 29 C 67 25, 66 22, 64 21 Z",
    bodyPatches: [
      {
        d: "M 55 44 C 62 46, 65 54, 61 62 C 58 66, 54 67, 51 66 C 54 59, 54 51, 55 44 Z",
        fillMode: "wash",
        role: "accent",
      },
    ],
    bodyHighlight: "M 60 24 C 53 23, 48 27, 48 34 C 48 36, 51 36, 51 34 C 51 29, 55 26, 60 26.5 Z",
    sketchPass: "M 63 22 C 53 19.5, 45 25, 45.5 35 C 46 42, 40.5 48, 40.5 58",
    hatchTicks: [
      "M 39 52 L 35 53",
      "M 39 58 L 35 59.5",
      "M 41 64 L 37 66",
      "M 44 70 L 40 72",
      "M 44 27 L 40 25.5",
      "M 44 33 L 40 32.5",
    ],
    smallHatchTicks: ["M 39 54 L 35 55.5", "M 41 63 L 37 65"],
    wireRibs: [
      "M 40 49 C 49 48, 58 49, 64 52",
      "M 39.5 56 C 49 55, 59 56.5, 65 59.5",
      "M 41 63 C 49 62.5, 57 64, 61 66.5",
    ],
    smallWireRibs: ["M 40 52 C 50 51, 59 52.5, 64 55.5", "M 40.5 60 C 49 59.5, 58 61, 62 63.5"],
    coreMarks: [
      // Belly armor ridges
      "M 51 48.5 C 56 48.5, 61 49.5, 64.5 51.5",
      "M 50 55 C 56 55, 61 56, 65 58",
      "M 50 61.5 C 55 61.5, 59 62.5, 62 64",
      // Cheek gill curl
      "M 51 31 C 49 34, 50 37.5, 53 39",
    ],
    detailMarks: ["M 36 50 L 26 49 M 36 54.5 L 26 55.5", "M 78 32.5 L 78 36.5"],
    frontNearFins: [
      // Tiny cheek pectoral fin
      { d: "M 49 34 C 43 34, 40 37.5, 43 40.5 C 45 42.5, 49 40, 50 36.5 Z", fillMode: "wash", role: "fin" },
    ],
    eyes: {
      near: { x: 58.5, y: 29.5, scale: 0.92 },
      far: { x: 65.8, y: 27.2, scaleX: 0.85, scaleY: 0.9 },
    },
    tailPivot: { x: 48, y: 72 },
    finPivot: { x: 38, y: 53 },
    bubbleOrigin: { x: 87, y: 31 },
  },

  // 8. 高挑神仙鱼 (Angelfish)
  angelfish: {
    id: "angelfish",
    farFins: [
      { d: "M 32 48 C 23 41, 16 42, 16 50 C 16 57, 23 59, 32 54 Z", fillMode: "extrude", role: "tail" },
      // Far top sail edge
      { d: "M 48 31 C 43 18, 37 11, 33 10 C 41 11, 51 18, 57 28 Z", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      { d: "M 33 47.5 C 23 39, 14 41, 14.5 51 C 15 61, 24 63, 33 55 Z", fillMode: "wash", role: "tail" },
      // Tall majestic top sail fin & bottom ventral sail fin
      { d: "M 47 32 C 43 18, 37 11, 34 9.5 C 47 11, 60 19, 66 32 Z", fillMode: "fill", role: "fin" },
      { d: "M 47 68 C 42 80, 36 88, 32 90.5 C 45 89, 58 80, 64 68 Z", fillMode: "wash", role: "fin" },
    ],
    extrudeWalls: [
      "M 79 39 C 70 28, 56 25, 43 30 C 35 33, 30 40, 29 48 L 34 50 C 36 41, 44 34, 57 32.5 C 67 32, 74 35, 79 39 Z",
      "M 33 55 C 37 65, 47 72, 61 71 C 71 70, 79 64, 83 56 C 78 62, 70 66, 60 67 C 47 68, 38 62, 35 53 Z",
    ],
    wireExtrudeContours: [
      "M 79 39 C 70 28, 56 25, 43 30 C 35 33, 30 40, 29 48",
      "M 33 55 C 37 65, 47 72, 61 71 C 71 70, 79 64, 83 56",
    ],
    body: "M 86 50 C 81 38, 69 32, 56 32.5 C 43 33, 34 40.5, 32.5 50 C 34 59.5, 43 67, 56 67.5 C 69 68, 81 62, 86 50 Z",
    bodyPatches: [
      // Angelfish iconic curved vertical stripe
      {
        d: "M 53 32.8 C 48 44, 48 56, 53 67.2 L 58.5 67.2 C 53.5 56, 53.5 44, 58.5 32.8 Z",
        fillMode: "extrude",
        role: "accent",
      },
    ],
    bodyHighlight: "M 76 42 C 69 36.5, 58 35.5, 48 38 C 45.5 38.8, 45.5 41, 48 41.2 C 57 39.5, 67 40.5, 74 44.5 Z",
    sketchPass: "M 84.8 50 C 80 39, 68.5 33.2, 56 33.5 C 45 33.8, 37 40, 34.5 48",
    hatchTicks: [
      "M 39 60.5 L 36.5 65",
      "M 46 65.5 L 44 70",
      "M 54 67.5 L 52.5 72",
      "M 38 35.5 L 35 32",
      "M 46 31.5 L 43.5 28",
    ],
    smallHatchTicks: ["M 42 63 L 39.5 67.5", "M 52 67 L 50.5 71.5"],
    wireRibs: ["M 45 31 C 40 43, 40 57, 45 69", "M 57 29.5 C 52 43, 52 57, 57 70.5", "M 69 33 C 73 44, 73 56, 69 67"],
    smallWireRibs: ["M 53 31 C 48 43, 48 57, 53 69"],
    coreMarks: [
      "M 53 33 C 48 44, 48 56, 53 67",
      "M 58.5 33 C 53.5 44, 53.5 56, 58.5 67",
      "M 64.5 42 C 62 47.5, 62 53, 65 57",
      "M 78.5 54.5 Q 81.8 56.2 84.2 53.5",
    ],
    detailMarks: [
      "M 52 29 C 48 22, 44 16, 40 13 M 58 30 C 55 24, 51 19, 47 15",
      "M 52 71 C 48 78, 43 83, 39 86 M 57 70 C 54 76, 50 81, 46 84",
    ],
    frontNearFins: [
      { d: "M 61 56.5 C 53 56.5, 47.5 62.5, 50 68 C 52 72.5, 60 68.5, 63 60.5 Z", fillMode: "wash", role: "fin" },
    ],
    eyes: {
      near: { x: 71.5, y: 45.5 },
      far: { x: 80.5, y: 42.2 },
    },
    tailPivot: { x: 33, y: 51 },
    finPivot: { x: 61, y: 58 },
    bubbleOrigin: { x: 89, y: 46 },
  },

  // 9. 条纹小丑鱼 (Clownfish)
  clownfish: {
    id: "clownfish",
    farFins: [
      { d: "M 28 48 C 19 40, 11 42, 11 51 C 11 59, 19 61, 28 55 Z", fillMode: "extrude", role: "tail" },
      { d: "M 39 32 C 37 22, 44 19, 51 24 C 55 20, 62 21, 64 29", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      // Rounded paddle tail
      { d: "M 29 47.5 C 18 38, 9 42, 9.5 52 C 10 62, 19 65, 29.5 56.5 Z", fillMode: "fill", role: "tail" },
      // Twin-humped rounded dorsal fin
      { d: "M 41 31.5 C 39 21.5, 47 18.5, 54 24.5 C 58 19.5, 66 20.5, 67.5 30.5", fillMode: "fill", role: "fin" },
    ],
    extrudeWalls: [
      "M 81 39 C 73 27, 57 23, 41 26.5 C 31 28.8, 25 36.5, 24 46.5 L 29.5 48.5 C 33 38.5, 43 31.5, 57.5 31 C 69 30.8, 76.5 34, 81 39 Z",
      "M 29.5 56.5 C 35 68, 49 75, 66.5 73 C 76.5 71.5, 83 65.5, 85.5 57.5 C 81.5 64, 73.5 68, 63.5 69 C 48.5 70, 36.5 65, 31.5 55 Z",
    ],
    wireExtrudeContours: [
      "M 81 39 C 73 27, 57 23, 41 26.5 C 31 28.8, 25 36.5, 24 46.5",
      "M 29.5 56.5 C 35 68, 49 75, 66.5 73 C 76.5 71.5, 83 65.5, 85.5 57.5",
    ],
    body: "M 87 51 C 87 38.5, 75 30.5, 58 31 C 42 31.5, 31 39, 28.5 48.5 C 27.8 51, 28 54, 29.8 56.5 C 36 66, 50 70.5, 65.5 69 C 78.5 67.5, 87 60.5, 87 51 Z",
    bodyPatches: [
      // Clownfish 2 iconic white/wash 3D saddle bands!
      {
        d: "M 43 32.5 C 39 44, 39 56, 44 67.2 L 50.5 68.2 C 45.5 56.5, 45.5 44, 50 31.5 Z",
        fillMode: "paper",
        role: "accent",
      },
      {
        d: "M 61.5 31.2 C 57.5 43.5, 57.5 57, 62.5 69 L 68.5 68.5 C 64 56.5, 64 43.5, 68 31.8 Z",
        fillMode: "paper",
        role: "accent",
      },
    ],
    bodyHighlight: "M 78 40.5 C 73 35.5, 66 34, 53 35 C 51 35.5, 51 37.5, 53 37.8 C 64 37, 71 38, 76 43 Z",
    sketchPass: "M 86 51.5 C 85.2 39.5, 74 31.8, 58 32 C 44 32.2, 34 38.5, 30.5 46.5",
    hatchTicks: [
      "M 35 61 L 32.5 65.5",
      "M 42 65.5 L 39.5 70",
      "M 50 68 L 48 72.5",
      "M 58 69 L 56.8 73.5",
      "M 34 34.5 L 31 31",
      "M 42 29.8 L 39.5 26.2",
    ],
    smallHatchTicks: ["M 38 63 L 35.5 67.5", "M 50 68 L 48 72.5"],
    wireRibs: [
      "M 43 32.5 C 39 44, 39 56, 44 67.2",
      "M 50 31.5 C 45.5 44, 45.5 56.5, 50.5 68.2",
      "M 61.5 31.2 C 57.5 43.5, 57.5 57, 62.5 69",
      "M 68 31.8 C 64 43.5, 64 56.5, 68.5 68.5",
    ],
    smallWireRibs: ["M 46.5 32 C 42 44, 42 56, 47 67.8", "M 65 31.5 C 61 44, 61 56.5, 65.5 68.8"],
    coreMarks: [
      // Band outlines
      "M 43 32.5 C 39 44, 39 56, 44 67.2",
      "M 50 31.5 C 45.5 44, 45.5 56.5, 50.5 68.2",
      "M 61.5 31.2 C 57.5 43.5, 57.5 57, 62.5 69",
      "M 68 31.8 C 64 43.5, 64 56.5, 68.5 68.5",
      "M 79.5 56.5 Q 83 58.5 85.5 55.5",
    ],
    detailMarks: ["M 25 49.5 L 14 47 M 25 53.5 L 14 56", "M 58 60.5 L 51 66.5"],
    frontNearFins: [
      { d: "M 59.5 56.5 C 51 56, 45 62.5, 47.5 69.5 C 49.5 74.5, 59 70.5, 62 61.5 Z", fillMode: "fill", role: "fin" },
    ],
    eyes: {
      near: { x: 74.0, y: 45.2 },
      far: { x: 83.0, y: 41.6 },
    },
    tailPivot: { x: 29, y: 52 },
    finPivot: { x: 59, y: 59 },
    bubbleOrigin: { x: 89, y: 48 },
  },

  // 10. 喷水小鲸鱼 (Mini Whale)
  whale: {
    id: "whale",
    farFins: [
      // Far horizontal tail fluke
      { d: "M 24 49 C 16 39, 9 36, 8 42 C 7 47, 14 51, 22 52 Z", fillMode: "extrude", role: "tail" },
      { d: "M 70 67 C 68 75, 61 77, 59 72 C 58 69, 63 67, 69 67 Z", fillMode: "extrude", role: "fin" },
    ],
    backNearFins: [
      // Near upturned whale tail fluke
      {
        d: "M 25 50 C 17 40, 9 38, 7.5 44 C 6.5 49, 14 54, 21 55 C 15 58, 11 65, 14.5 69 C 18 72, 24 64, 27 56 Z",
        fillMode: "fill",
        role: "tail",
      },
      // Cute small stubby back dorsal hump
      { d: "M 39 34 C 37 28, 42 26, 46 31", fillMode: "extrude", role: "fin" },
    ],
    extrudeWalls: [
      "M 84 36 C 77 23, 59 20, 42 25 C 32 28, 25 36, 22 47 L 27 50 C 31 39, 41 30.5, 58 29 C 72 28, 80 31, 84 36 Z",
      "M 27 57 C 33 68, 48 75, 68 74 C 80 73, 87 67, 89 58 C 84 65, 75 69, 64 70 C 47 71, 35 65.5, 29 55 Z",
    ],
    wireExtrudeContours: [
      "M 84 36 C 77 23, 59 20, 42 25 C 32 28, 25 36, 22 47",
      "M 27 57 C 33 68, 48 75, 68 74 C 80 73, 87 67, 89 58",
    ],
    // Boxy-rounded lovable baby whale silhouette
    body: "M 89 48 C 89 33, 78 28, 59 29 C 42 30, 31 38, 26 49.5 C 25 52, 25.5 55, 27.5 57 C 34 66, 48 71, 66 70 C 81 69, 89 62, 89 48 Z",
    bodyPatches: [
      // Pleated lighter whale underbelly from chin to tail
      {
        d: "M 35 58 C 48 56, 70 55.5, 88.5 55 C 86 65, 78 69.5, 65 70 C 49 70.5, 39 65.5, 35 58 Z",
        fillMode: "wash",
        role: "accent",
      },
    ],
    bodyHighlight:
      "M 80 37 C 72 32, 57 31.5, 44 35 C 41 36, 41 38.5, 44 38.8 C 56 36.5, 70 36.5, 78 40.5 C 80.5 41.8, 82 39, 80 37 Z",
    sketchPass: "M 88 48.5 C 87.5 34.5, 77 29.2, 59 30 C 44 30.8, 34 37.5, 28.5 47.5",
    hatchTicks: [
      "M 34 60.5 L 31.5 65",
      "M 41 65 L 39 69.5",
      "M 49 68 L 47.5 72.5",
      "M 57.5 69.5 L 56.5 74",
      "M 34 34 L 31 30.5",
      "M 43 29.5 L 40.5 25.5",
    ],
    smallHatchTicks: ["M 38 63 L 35.5 67.5", "M 50 68 L 48.5 72.5"],
    wireRibs: [
      "M 43 26.5 C 37 40, 37 58, 44 71.5",
      "M 58 24.5 C 52 40, 52 60, 59 73.5",
      "M 73 26 C 78 40, 78 59, 72 72.5",
    ],
    smallWireRibs: ["M 52 25.5 C 46 40, 46 59, 53 72.5"],
    coreMarks: [
      // Iconic water spout fountain from blowhole!
      "M 63 26 C 63 17, 56 12, 50 15",
      "M 65.5 26 C 67 16, 74 12, 79 16",
      // Belly throat pleat line & wide gentle whale smile
      "M 35 58 C 50 56, 70 55.5, 88 55",
      "M 45 63.5 C 58 62.5, 73 62, 85 61",
    ],
    detailMarks: [
      "M 52 67.5 C 62 67, 73 66.5, 81 65.5",
      "M 48 18.5 C 47 19.5, 46 21, 47 22 M 81 19.5 C 82 20.5, 82.5 22, 81.5 23",
    ],
    frontNearFins: [
      { d: "M 59 57.5 C 50 58, 43 65, 45.5 72.5 C 47.5 78, 58 73, 61.5 62.5 Z", fillMode: "fill", role: "fin" },
    ],
    eyes: {
      near: { x: 72.5, y: 47.5, scale: 0.95 },
      far: { x: 83.2, y: 44.0, scaleX: 0.9, scaleY: 0.95 },
    },
    tailPivot: { x: 26, y: 52 },
    finPivot: { x: 59, y: 60 },
    bubbleOrigin: { x: 91, y: 45 },
  },
};

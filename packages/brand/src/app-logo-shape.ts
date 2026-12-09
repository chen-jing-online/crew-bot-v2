// The crew bot mark as plain data, so that a canvas can draw the same mark that
// `AppLogo` draws as SVG: the social cards in apps/auth-api do.

/** The mark is a square of this side, in its own units. */
export const APP_LOGO_SIZE = 240;
/** The corner radius of the square, in the same units. */
export const APP_LOGO_CORNER = 54;

/** Single-stroke crossing fish silhouette scaled to the 240x240 AppLogo viewBox. */
export const APP_LOGO_FISH_PATH =
  "M 37.2 75.6 C 60 61.2, 84 78, 100.8 115.2 C 117.6 152.4, 134.4 183.6, 163.2 181.2 C 190.8 178.8, 204 150, 202.8 117.6 C 201.6 84, 178.8 56.4, 151.2 58.8 C 122.4 61.2, 110.4 88.8, 100.8 115.2 C 90 144, 69.6 168, 40.8 165.6";

export const APP_LOGO_FISH_EYE = {
  x: 164.4,
  y: 94.8,
  r: 8.64,
} as const;

/** Each eye is one scribbled stroke, as SVG `points`. */
export const APP_LOGO_EYE_POINTS = {
  left: "43.55 93.61 64.69 81.41 36.48 108.04 79.67 83.11 35.93 122.88 91.58 90.74 38.9 132.69 97.66 98.76 42.44 138.88 100.43 105.4 46.9 143.83 101.97 112.04 55.08 149.51 101.83 122.52 73.01 152.43 94.14 140.23",
  right:
    "145.65 93.61 166.79 81.41 140.83 101.52 175.58 81.46 138.3 109.53 183.18 83.63 137.55 117.43 189.67 87.33 139.67 129.39 197.88 95.78 142.92 136.32 201.52 102.48 149.03 143.86 204.07 112.08 159.14 150.37 203.51 124.75 169.28 152.61 199.82 134.98",
} as const;

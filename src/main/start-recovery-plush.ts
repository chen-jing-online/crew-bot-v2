// Inline brand mark for the start recovery window. No external assets or network requests.
export function recoveryPlushSvg(): string {
  return [
    '<svg class="plush" viewBox="0 0 48 48" aria-hidden="true" focusable="false">',
    '<rect x="2" y="2" width="44" height="44" rx="11" fill="#191919"/>',
    '<circle cx="19.5" cy="24" r="7.5" fill="none" stroke="#ffffff" stroke-width="3.6"/>',
    '<path d="M28.5 16.5 a7.5 7.5 0 1 1 -6.4 11.6" fill="none" stroke="#f1c27d" stroke-width="3.6" stroke-linecap="round"/>',
    "</svg>",
  ].join("");
}

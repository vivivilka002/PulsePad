/* Accent-driven theme: one seed color generates a Metrolist-like Material tonal palette.
   Surfaces, panels, buttons, focus rings and text tints are all derived in OKLCH. */

export const DEFAULT_SEED = '#699fff';

export const THEME_PRESETS = [
  { id: 'periwinkle', name: 'Periwinkle', color: '#699fff' },
  { id: 'ocean', name: 'Ocean', color: '#2f95ff' },
  { id: 'aqua', name: 'Aqua', color: '#1fc4c9' },
  { id: 'mint', name: 'Mint', color: '#3ecb92' },
  { id: 'lime', name: 'Lime', color: '#9bd14d' },
  { id: 'amber', name: 'Amber', color: '#f2b13c' },
  { id: 'coral', name: 'Coral', color: '#ff7a5c' },
  { id: 'rose', name: 'Rose', color: '#f06292' },
  { id: 'violet', name: 'Lavender', color: '#a27cff' },
  { id: 'graphite', name: 'Graphite', color: '#aab6cc' },
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const clamp01 = (v) => clamp(v, 0, 1);

export function normalizeSeed(value) {
  if (typeof value !== 'string') return DEFAULT_SEED;
  let s = value.trim().toLowerCase();
  if (/^[0-9a-f]{6}$/.test(s)) s = `#${s}`;
  if (/^#[0-9a-f]{3}$/.test(s)) s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return /^#[0-9a-f]{6}$/.test(s) ? s : DEFAULT_SEED;
}

function hexToRgb(hex) {
  const s = normalizeSeed(hex);
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
}

const toLinear = (c) => {
  const v = clamp01(c / 255);
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const fromLinear = (v) => {
  const c = clamp01(v);
  return c <= 0.0031308 ? 12.92 * c : 1.055 * (c ** (1 / 2.4)) - 0.055;
};

function rgbToOklch(rgb) {
  const r = toLinear(rgb[0]);
  const g = toLinear(rgb[1]);
  const b = toLinear(rgb[2]);
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  let h = (Math.atan2(B, A) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l: L, c: Math.hypot(A, B), h };
}

function oklchToLinear(l, c, h) {
  const rad = (h * Math.PI) / 180;
  const A = c * Math.cos(rad);
  const B = c * Math.sin(rad);
  const l_ = l + 0.3963377774 * A + 0.2158037573 * B;
  const m_ = l - 0.1055613458 * A - 0.0638541728 * B;
  const s_ = l - 0.0894841775 * A - 1.291485548 * B;
  const L = l_ * l_ * l_;
  const M = m_ * m_ * m_;
  const S = s_ * s_ * s_;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}

/* Converts OKLCH to sRGB hex, reducing chroma until the color fits the sRGB gamut. */
function oklchToHex(l, c, h) {
  const L = clamp01(l);
  let C = Math.max(0, c);
  const hue = ((h % 360) + 360) % 360;
  let lin = oklchToLinear(L, C, hue);
  if (lin.some((v) => v < -0.0005 || v > 1.0005)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 18; i += 1) {
      const mid = (lo + hi) / 2;
      const test = oklchToLinear(L, mid, hue);
      if (test.some((v) => v < -0.0005 || v > 1.0005)) hi = mid;
      else lo = mid;
    }
    C = lo;
    lin = oklchToLinear(L, C, hue);
  }
  const bytes = lin.map((v) => Math.round(clamp01(fromLinear(v)) * 255));
  return `#${bytes.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function withAlpha(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp01(alpha)})`;
}

/* Builds the full CSS variable map from a single seed color. */
export function buildPalette(seedInput) {
  const seed = normalizeSeed(seedInput);
  const seedOklch = rgbToOklch(hexToRgb(seed));
  const hue = Number.isFinite(seedOklch.h) && seedOklch.c > 0.002 ? seedOklch.h : 261;
  const chroma = clamp(seedOklch.c, 0, 0.24);

  // Accent: keep the seed readable on dark surfaces and bright enough for dark ink.
  const accentL = clamp(seedOklch.l, 0.655, 0.84);
  const accentC = clamp(chroma, 0.032, 0.19);
  const accent = oklchToHex(accentL, accentC, hue);
  const accentLight = oklchToHex(clamp(accentL + 0.09, 0.75, 0.91), accentC * 0.72, (hue + 2) % 360);
  const accentHover = oklchToHex(clamp(accentL + 0.055, 0.72, 0.93), accentC * 0.95, hue);
  const accentDeep = oklchToHex(clamp(accentL - 0.10, 0.45, 0.75), accentC * 1.02, hue);
  const tint = oklchToHex(0.808, clamp(accentC * 0.64, 0.022, 0.105), (hue + 3) % 360);
  const onAccent = oklchToHex(0.205, Math.min(accentC * 0.58, 0.085), hue);

  // Deep tonal surfaces: low-chroma, seed-hued navy-like neutrals.
  const hueS = (hue + 3) % 360;
  const cs = clamp(chroma * 0.62, 0.016, 0.105);
  const tone = (l, mul) => oklchToHex(l, clamp(cs * mul, 0.008, 0.12), hueS);

  // Tinted text scale.
  const ct = clamp(chroma * 0.44, 0.006, 0.075);
  const ink = (l, mul, min = 0) => oklchToHex(l, clamp(ct * mul, min, 0.082), hueS);

  return {
    seed,
    accent,
    accentLight,
    accentHover,
    accentDeep,
    tint,
    onAccent,
    vars: {
      '--bg': tone(0.22, 0.92),
      '--bg-2': tone(0.238, 0.96),
      '--surface': tone(0.166, 0.84),
      '--surface-1': tone(0.221, 0.85),
      '--surface-deep': tone(0.212, 0.85),
      '--surface-well': tone(0.205, 0.84),
      '--surface-2': tone(0.255, 1.02),
      '--surface-2-soft': tone(0.247, 1.00),
      '--surface-2-strong': tone(0.278, 1.06),
      '--surface-3': tone(0.291, 1.08),
      '--surface-3-strong': tone(0.328, 1.18),
      '--surface-4': tone(0.328, 1.18),
      '--surface-raised': tone(0.246, 0.98),
      '--surface-field': tone(0.221, 0.85),
      '--text-strong': ink(0.962, 0.20, 0.004),
      '--text': ink(0.95, 0.34),
      '--text-soft': ink(0.862, 0.72),
      '--text-label': ink(0.788, 0.80),
      '--text-muted': ink(0.708, 0.97),
      '--text-dim': ink(0.638, 1.07),
      '--text-faint': ink(0.574, 1.12),
      '--accent': accent,
      '--accent-light': accentLight,
      '--accent-hover': accentHover,
      '--accent-deep': accentDeep,
      '--accent-soft': `color-mix(in srgb, ${accent} 16%, transparent)`,
      '--on-accent': onAccent,
      '--tint': tint,
      '--stroke': `color-mix(in srgb, ${tint} 10%, transparent)`,
      '--stroke-2': `color-mix(in srgb, ${tint} 20%, transparent)`,
      '--accent-ink': onAccent,
    },
  };
}

/* Applies the palette to the document (inline custom properties win over stylesheet tokens). */
export function applyTheme(seedInput) {
  const palette = buildPalette(seedInput);
  if (typeof document === 'undefined') return palette;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(palette.vars)) root.style.setProperty(name, value);
  root.dataset.themeSeed = palette.seed;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', palette.vars['--bg']);
  return palette;
}

export function isPresetSeed(seed) {
  const s = normalizeSeed(seed);
  return THEME_PRESETS.some((p) => p.color === s);
}

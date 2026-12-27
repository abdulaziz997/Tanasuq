import { T } from './i18n';

/**
 * Detects the font the browser actually uses to render an element, not just the font-family written in CSS:
 * measures the text with the full stack, then with each candidate alone, and accepts the loaded font whose measurement matches.
 */
export const FONT_CANDIDATES = ['Thmanyah Serif Display', 'Thmanyah Sans', 'IBM Plex Sans Arabic'] as const;

const ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;

function width(font: string, text: string) {
  if (!ctx) return 0;
  ctx.font = font;
  return Math.round(ctx.measureText(text).width * 10) / 10;
}

function loadedFace(family: string, weight: number) {
  return [...document.fonts].some((f) => {
    if (f.family.replace(/["']/g, '') !== family || f.status !== 'loaded') return false;
    const [lo, hi = lo] = f.weight.split(' ').map(Number);
    return weight >= lo! - 100 && weight <= hi! + 100;
  });
}

export async function probeFont(el: Element): Promise<string> {
  const cs = getComputedStyle(el);
  const text = (el.textContent ?? '').trim() || 'تناسق';
  const weight = Number(cs.fontWeight) || 400;
  const size = cs.fontSize;
  await Promise.all(FONT_CANDIDATES.map((f) => document.fonts.load(`${weight} ${size} "${f}"`, text).catch(() => [])));
  const actual = width(`${weight} ${size} ${cs.fontFamily}`, text);
  for (const family of FONT_CANDIDATES) {
    if (loadedFace(family, weight) && width(`${weight} ${size} "${family}"`, text) === actual) return family;
  }
  return T.type.fallback;
}

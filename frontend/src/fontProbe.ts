import { T } from './i18n';

/**
 * يحدد الخط الذي يرسم به المتصفح نص عنصر فعليًا، لا اسم font-family المكتوب في CSS فقط:
 * يقيس عرض النص بالسلسلة الكاملة ثم بكل خط مرشّح وحده، ويقبل الخط الذي حُمّل فعلًا وتطابق قياسه.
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

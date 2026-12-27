/**
 * يربط ملفات «خط ثمانية» بالموقع بعد تنزيلها من الصفحة الرسمية.
 *
 * 1) نزّل الخط من صفحة ثمانية الرسمية (يُرسل إلى بريدك).
 * 2) ضع ملفات OTF في المجلد: frontend/public/fonts/thmanyah/
 * 3) شغّل: npm run fonts:thmanyah
 *
 * الملفات مستبعدة من git لأن رخصة الخط تمنع إعادة توزيعه أو رفعه للتحميل.
 * الأوزان تُستنتج من أسماء الملفات (Light/Regular/Medium/Bold/Black...).
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIR = path.join(ROOT, 'frontend/public/fonts/thmanyah');
const OUT = path.join(ROOT, 'frontend/src/generated/thmanyah.css');
mkdirSync(DIR, { recursive: true });
mkdirSync(path.dirname(OUT), { recursive: true });

const WEIGHTS: [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/extra\s*light|ultra\s*light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi\s*bold|demi/i, 600],
  [/extra\s*bold|ultra\s*bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
  [/regular|normal|book|roman/i, 400],
];

const files = readdirSync(DIR).filter((f) => /\.(otf|ttf|woff2?)$/i.test(f));
const faces = files.map((f) => {
  const weight = WEIGHTS.find(([re]) => re.test(f))?.[1] ?? 400;
  const family = /serif/i.test(f) && !/sans/i.test(f) ? 'Thmanyah Serif' : 'Thmanyah Sans';
  const fmt = f.toLowerCase().endsWith('.woff2') ? 'woff2' : f.toLowerCase().endsWith('.woff') ? 'woff' : f.toLowerCase().endsWith('.ttf') ? 'truetype' : 'opentype';
  const local = `local('${family}${weight === 400 ? '' : ' ' + f.replace(/\.[^.]+$/, '').split(/[-_ ]/).pop()}')`;
  return `@font-face {\n  font-family: '${family}';\n  src: ${local}, url('/fonts/thmanyah/${encodeURI(f)}') format('${fmt}');\n  font-weight: ${weight};\n  font-style: normal;\n  font-display: swap;\n}`;
});

const header = '/* مولّد بواسطة scripts/setup-thmanyah.ts — لا تعدّله يدويًا */\n';
// دون ملفات في المشروع: الخط المثبّت على الجهاز فقط (local)، وإلا يعمل الخط البديل.
// local() يطابق الاسم الكامل أو اسم PostScript كما في جدول name داخل ملفات ثمانية الرسمية.
const localOnly = (
  [
    [300, 'thmanyah sans Light', 'thmanyahsans-Light'],
    [400, 'thmanyah sans Regular', 'thmanyahsans-Regular'],
    // لا يوجد وزن 600 في الخط؛ نجعل semibold يستخدم Medium بدل تكبيره إلى Bold
    ['500 600', 'thmanyah sans Medium', 'thmanyahsans-Medium'],
    [700, 'thmanyah sans Bold', 'thmanyahsans-Bold'],
    [900, 'thmanyah sans Black', 'thmanyahsans-Black'],
  ] as const
).map(
  ([w, full, ps]) =>
    `@font-face {
  font-family: 'Thmanyah Sans';
  src: local('${full}'), local('${ps}');
  font-weight: ${w};
  font-style: normal;
  font-display: swap;
}`,
);
// ثمانية سيرف ديسبلاي: الخط الأساسي لكل الواجهة، من الخط المثبّت محليًا
const serifDisplay = (
  [
    [300, 'thmanyah serif display Light', 'thmanyahserifdisplay-Light'],
    [400, 'thmanyah serif display Regular', 'thmanyahserifdisplay-Regular'],
    ['500 600', 'thmanyah serif display Medium', 'thmanyahserifdisplay-Medium'],
    [700, 'thmanyah serif display Bold', 'thmanyahserifdisplay-Bold'],
    [900, 'thmanyah serif display Black', 'thmanyahserifdisplay-Black'],
  ] as const
).map(
  ([w, full, ps]) =>
    `@font-face {\n  font-family: 'Thmanyah Serif Display';\n  src: local('${full}'), local('${ps}');\n  font-weight: ${w};\n  font-style: normal;\n  font-display: swap;\n}`,
);
writeFileSync(OUT, header + (faces.length ? faces : [...localOnly, ...serifDisplay]).join('\n') + '\n');
console.log(faces.length ? `رُبط ${faces.length} ملف خط: ${files.join('، ')}` : `لم تُوجد ملفات في ${DIR}`);

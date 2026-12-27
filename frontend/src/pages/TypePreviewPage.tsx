import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { PageHeader, Section } from '../components/ui';
import { probeFont } from '../fontProbe';
import { href } from '../router';
import { T } from '../i18n';

/** Text with the font the browser actually rendered shown below it */
function Probe({ className, style, expected, children }: { className: string; style?: CSSProperties; expected: string; children: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [actual, setActual] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void document.fonts.ready.then(() => (ref.current ? probeFont(ref.current) : null)).then((f) => alive && setActual(f));
    return () => {
      alive = false;
    };
  }, []);
  const ok = actual === expected;
  return (
    <div className="flex flex-col gap-1">
      <p ref={ref} data-testid="type-sample" data-expected={expected} data-actual={actual ?? ''} className={className} style={style}>
        {children}
      </p>
      <p className={`text-[14px] ${actual === null ? 'text-muted' : ok ? 'text-clear' : 'font-semibold text-high'}`}>
        {actual === null ? T.type.checking : ok ? T.type.rendered(actual) : T.type.mismatch(expected, actual)}
      </p>
    </div>
  );
}

const SANS: CSSProperties = { fontFamily: "'Thmanyah Sans', 'IBM Plex Sans Arabic', sans-serif" };
const SAMPLES: [string, string][] = [
  ['font-bold text-[30px] leading-[1.35]', 'تداخل المياه والإنارة لمدة 6 أيام'],
  ['text-[15px] leading-relaxed', 'المشروعان P01 وP02 يعملان على المقطع نفسه في الوقت نفسه من 2027-01-15 إلى 2027-01-20.'],
  ['font-semibold text-[15px]', 'تمديد شبكة مياه — جهة المياه — 2027-01-01'],
  ['text-[14px]', 'حفر: نعم — المقطع 1 (S01)'],
];

/** Compares the adopted font (Thmanyah Serif Display) with the previous Thmanyah Sans, verifying the font actually rendered. */
export function TypePreviewPage() {
  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <PageHeader title={T.type.title} description={T.type.desc} />
      <Section title={T.type.section}>
        <div className="grid gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <p className="text-[14px] font-semibold text-muted">{T.type.current}</p>
            {SAMPLES.map(([cls, text]) => (
              <Probe key={text} className={`${cls} text-ink`} expected="Thmanyah Serif Display">
                {text}
              </Probe>
            ))}
          </div>
          <div className="flex flex-col gap-4">
            <p className="text-[14px] font-semibold text-muted">{T.type.previous}</p>
            {SAMPLES.map(([cls, text]) => (
              <Probe key={text} className={`${cls} text-ink`} style={SANS} expected="Thmanyah Sans">
                {text}
              </Probe>
            ))}
          </div>
        </div>
      </Section>
      <p className="text-[15px] text-on-canvas-muted">
        {T.type.weights}{' '}
        <a className="font-semibold text-accent underline" href={href('/about')}>
          {T.type.back}
        </a>
      </p>
    </div>
  );
}

import { PageHeader, Section } from '../components/ui';
import { T } from '../i18n';
import { href } from '../router';
import { useSession } from '../session';

const list = 'flex list-disc flex-col gap-2 ps-5 text-[15px] leading-relaxed';

export function AboutPage() {
  const { ai } = useSession();
  const a = T.about;
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <PageHeader title={a.title} description={a.desc} />

      <Section title={a.detect}>
        <ul className={list}>
          <li>{a.pairs}</li>
          <li>
            <strong>{a.r1}</strong> {a.r1t}
          </li>
          <li>
            <strong>{a.r2}</strong> {a.r2t}
          </li>
          <li>
            <strong>{a.r3}</strong> {a.r3t}
          </li>
          <li>{a.digField}</li>
          <li>{a.overlapAny}</li>
          <li>{a.windows}</li>
        </ul>
      </Section>

      <Section title={a.constraints}>
        <ul className={list}>
          {[a.c1, a.c2, a.c3, a.c4, a.c5, a.c6].map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </Section>

      <Section title={a.ai}>
        <ul className={list}>
          <li>
            {a.aiAssistant} {ai.assistant.mode === 'gemini' ? a.aiConnected : a.aiDemo}. {a.aiRole}
          </li>
          {!ai.enabled && ai.assistant.mode === 'demo' ? <li className="font-semibold">{a.aiOff}</li> : null}
          <li>{a.aiDocs}</li>
          <li>{a.aiDeterministic}</li>
          <li>{a.aiLater}</li>
        </ul>
      </Section>

      <Section title={a.limits}>
        <ul className={list}>
          <li className="text-muted">{a.l1}</li>
          {[a.l2, a.l3, a.l4, a.l5, a.l6].map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </Section>

      <Section title={a.language}>
        <ul className={list}>
          {[a.lang1, a.lang2, a.lang3].map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </Section>

      <Section title={a.font}>
        <p className="text-[15px] leading-relaxed">
          {a.fontText}{' '}
          <a className="font-semibold text-action-strong underline" href={href('/about/type')}>
            {a.fontLink}
          </a>
        </p>
      </Section>
    </div>
  );
}

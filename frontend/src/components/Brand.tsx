import { T } from '../i18n';

/**
 * Tanaseq mark: two works (earthy brown and burnt orange) meet at a coordination node, then continue as one path.
 * No background square, so it reads as one unit with the name. Mirrored in Arabic so the path points towards the name.
 */
export function BrandMark({ className = 'size-9', tone = 'light' }: { className?: string; tone?: 'light' | 'dark' }) {
  const ink = tone === 'light' ? '#3A2A20' : '#F7EEE2';
  const node = tone === 'light' ? '#FBF4E9' : '#3A2A20';
  return (
    <svg viewBox="0 0 40 40" className={`${className} shrink-0 rtl:-scale-x-100`} aria-hidden fill="none">
      <path d="M4.5 11h8.2c4.4 0 6.6 3.1 8.2 9" stroke={ink} strokeWidth="3.6" strokeLinecap="round" />
      <path d="M4.5 29h8.2c4.4 0 6.6-3.1 8.2-9" stroke="#C85A24" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M21 20h14.5" stroke="#C85A24" strokeWidth="3.6" strokeLinecap="round" />
      <circle cx="21.2" cy="20" r="4.8" fill={node} stroke={ink} strokeWidth="2.6" />
    </svg>
  );
}

/** Full logo: mark + product name (Arabic or Latin) + optional tagline */
export function BrandLogo({
  size = 'md',
  tone = 'light',
  tagline = true,
  taglineClass = '',
}: {
  size?: 'md' | 'lg';
  tone?: 'light' | 'dark';
  tagline?: boolean;
  /** Hides the tagline, e.g. on small screens */
  taglineClass?: string;
}) {
  const lg = size === 'lg';
  return (
    <span className="flex items-center gap-2" data-testid="brand-logo">
      <BrandMark className={lg ? 'size-12' : 'size-9'} tone={tone} />
      <span className="min-w-0">
        <span
          className={`block font-display leading-none font-bold ${lg ? 'text-[34px]' : 'text-[24px]'} ${tone === 'light' ? 'text-ink' : 'text-white'}`}
          data-testid="brand-name"
        >
          {T.brand.name}
        </span>
        {tagline ? (
          <span className={`mt-1 block truncate font-medium ${lg ? 'text-[15px]' : 'text-[12.5px]'} ${tone === 'light' ? 'text-muted' : 'text-white/70'} ${taglineClass}`}>
            {T.brand.tagline}
          </span>
        ) : null}
      </span>
    </span>
  );
}

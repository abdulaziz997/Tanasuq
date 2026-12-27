import { CircleAlert, CircleCheck, CircleDashed, CircleDot, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react';
import { REVIEW_LABELS, type Priority, type ReviewStatus } from '../../../shared/types';
import { dateLocale, T } from '../i18n';

/* ---------- Buttons ---------- */
type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'danger-solid';
const variants: Record<Variant, string> = {
  primary: 'bg-action text-white shadow-[0_6px_14px_-8px_rgb(208_66_8/0.8)] hover:bg-action-strong disabled:bg-muted/50 disabled:shadow-none',
  secondary: 'border border-line-strong bg-surface text-ink hover:border-action hover:text-action-strong disabled:opacity-60',
  danger: 'border border-high/30 bg-surface text-high hover:bg-high-bg',
  'danger-solid': 'bg-high text-white hover:bg-high/90',
  ghost: 'text-ink hover:bg-line-soft',
};

export function Button({
  variant = 'secondary',
  busy = false,
  size = 'md',
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; size?: 'md' | 'sm' }) {
  const sizing = size === 'sm' ? 'min-h-9 px-3 text-[14px]' : 'min-h-11 px-4 text-[15px] lg:min-h-10';
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      aria-busy={busy || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-md)] font-semibold whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed ${sizing} ${variants[variant]} ${className}`}
    >
      {busy ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
}

/* ---------- Badges ---------- */
export type SegmentStatus = Priority | 'clear';

const statusStyle: Record<SegmentStatus, { cls: string; Icon: typeof TriangleAlert }> = {
  high: { cls: 'bg-high-bg text-high', Icon: TriangleAlert },
  medium: { cls: 'bg-medium-bg text-medium', Icon: CircleAlert },
  clear: { cls: 'bg-clear-bg text-clear', Icon: CircleCheck },
};

export function StatusBadge({ status, label }: { status: SegmentStatus; label?: string }) {
  const s = statusStyle[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[14px] font-semibold whitespace-nowrap ${s.cls}`}>
      <s.Icon aria-hidden className="size-3.5 shrink-0" />
      {label ?? { high: T.ui.badgeHigh, medium: T.ui.badgeMedium, clear: T.ui.badgeClear }[status]}
    </span>
  );
}

const reviewStyle: Record<ReviewStatus, { cls: string; Icon: typeof CircleDot }> = {
  new: { cls: 'border-ink/20 text-ink', Icon: CircleDashed },
  in_review: { cls: 'border-medium-line/60 text-medium', Icon: CircleDot },
  coordinated: { cls: 'border-clear-line/60 text-clear', Icon: CircleCheck },
};

export function ReviewBadge({ status }: { status: ReviewStatus }) {
  const s = reviewStyle[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[14px] font-medium whitespace-nowrap ${s.cls}`}>
      <s.Icon aria-hidden className="size-3.5" />
      {REVIEW_LABELS[status]}
    </span>
  );
}

/* ---------- Isolated Latin text ---------- */
export function Ltr({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={`ltr ${className}`}>
      {children}
    </bdi>
  );
}

// ISO dates and Latin IDs such as P01, S02 and SC-1A2B3C4D
const LTR_TOKEN = /(\d{4}-\d{2}-\d{2}|\bSC-[A-F0-9]{8}\b|\b[A-Z][A-Z0-9_]*\d+\b)/g;

/** Arabic text that isolates the dates and IDs inside it so their order is not reversed. */
export function BidiText({ text }: { text: string }) {
  const parts = text.split(LTR_TOKEN);
  return <>{parts.map((part, i) => (i % 2 === 1 ? <Ltr key={i}>{part}</Ltr> : part))}</>;
}

/* ---------- Fields ---------- */
export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
  children: (props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const msgId = `${id}-msg`;
  const describedBy = error || hint ? msgId : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-[14px] font-semibold text-ink">
        {label}
      </label>
      {children({ id, ...(error ? { 'aria-invalid': true as const } : {}), ...(describedBy ? { 'aria-describedby': describedBy } : {}) })}
      {error ? (
        <p id={msgId} className="text-[14px] text-high">
          {error}
        </p>
      ) : hint ? (
        <p id={msgId} className="text-[14px] text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const inputClass =
  'min-h-11 w-full rounded-[10px] border border-line-strong/80 bg-field px-3 text-[15px] text-body transition-colors duration-150 hover:border-line-strong focus:border-accent aria-[invalid=true]:border-high read-only:bg-paper lg:min-h-10';

export function FilterSelect({
  label,
  value,
  onChange,
  options,
  allLabel = T.common.all,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
  allLabel?: string;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-[14px] font-semibold text-ink">
      {label}
      <select className={`${inputClass} font-normal`} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/* ---------- Status messages ---------- */
export function Notice({ kind, children, action }: { kind: 'error' | 'success' | 'info' | 'warning'; children: ReactNode; action?: ReactNode }) {
  const styles = {
    error: 'border-high/30 bg-high-bg text-high',
    success: 'border-clear/30 bg-clear-bg text-clear',
    info: 'border-line bg-surface text-body',
    warning: 'border-confirm/30 bg-confirm-bg text-confirm',
  }[kind];
  const Icon = kind === 'error' ? TriangleAlert : kind === 'success' ? CircleCheck : CircleAlert;
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-[var(--radius-md)] border px-4 py-3 text-[15px] ${styles}`}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
      <p className="font-display text-[18px] font-bold text-ink">{title}</p>
      {children ? <div className="mx-auto mt-2 max-w-[60ch] text-[14px] text-muted">{children}</div> : null}
    </div>
  );
}

/** Skeleton loader: quiet lines instead of a "Loading" text, which stays available to screen readers */
export function LoadingBlock({ label = T.common.loading, className = 'h-40' }: { label?: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={`flex flex-col gap-3 overflow-hidden rounded-[var(--radius-lg)] border border-line bg-surface p-5 ${className}`}>
      <span className="sr-only">{label}</span>
      <span aria-hidden className="skeleton h-5 w-2/5 shrink-0" />
      <span aria-hidden className="skeleton h-3.5 w-11/12 shrink-0" />
      <span aria-hidden className="skeleton h-3.5 w-3/4 shrink-0" />
      <span aria-hidden className="skeleton h-3.5 w-5/6 shrink-0" />
    </div>
  );
}

/** Skeleton rows for a loading table */
export function SkeletonRows({ rows = 6, label = T.common.loading }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="overflow-hidden rounded-[var(--radius-lg)] border border-line bg-surface">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="h-12 border-b border-line bg-paper" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="flex items-center gap-4 border-b border-line-soft px-5 py-4 last:border-0">
          <span className="skeleton h-4 w-12" />
          <span className="skeleton h-4 flex-1" />
          <span className="skeleton h-4 w-24" />
          <span className="skeleton h-4 w-28 max-md:hidden" />
        </div>
      ))}
    </div>
  );
}

/* ---------- Dialogs and drawers: Escape closes and returns focus to the opening button ---------- */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
  drawer = false,
  description,
  canClose,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  drawer?: boolean;
  description?: ReactNode;
  /** Called before closing (Escape or the close button); false cancels closing (unsaved changes) */
  canClose?: () => boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      openerRef.current = document.activeElement as HTMLElement | null;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const shape = drawer
    ? 'drawer w-screen max-w-[100vw] sm:w-[min(600px,100vw)] rounded-none sm:rounded-s-[var(--radius-lg)]'
    : `m-auto max-h-[90dvh] w-[calc(100%-2rem)] rounded-[var(--radius-xl)] ${wide ? 'max-w-3xl' : 'max-w-lg'}`;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (canClose && !canClose()) e.preventDefault();
      }}
      onClose={() => {
        onClose();
        openerRef.current?.focus();
      }}
      className={`overflow-hidden border border-line bg-surface p-0 text-body shadow-lg ${shape}`}
    >
      {open ? (
        <div className={`flex flex-col ${drawer ? 'h-dvh' : 'max-h-[90dvh]'}`}>
          <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-[21px] font-bold">
                {title}
              </h2>
              {description ? <div className="mt-0.5 text-[14px] text-muted">{description}</div> : null}
            </div>
            <button
              type="button"
              onClick={() => {
                if (!canClose || canClose()) ref.current?.close();
              }}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-line-soft hover:text-ink"
              aria-label={T.common.close}
            >
              <X aria-hidden className="size-5" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
          {footer ? <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-paper/60 px-6 py-3">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

/** Closes the nearest open dialog (for a "Cancel" button inside it) */
export function closeDialogFrom(el: HTMLElement) {
  el.closest('dialog')?.close();
}

export function PageHeader({
  title,
  description,
  actions,
  headingRef,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        <h1 ref={headingRef} tabIndex={-1} className="font-heading text-[30px] leading-[1.35] font-bold text-on-canvas outline-none lg:text-[38px]">
          {title}
        </h1>
        {description ? <p className="mt-1 max-w-[72ch] text-[16px] text-on-canvas-muted">{description}</p> : null}
      </div>
      {actions ? <div className="no-print relative flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

export function Section({ title, actions, children, className = '' }: { title: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`min-w-0 rounded-[var(--radius-xl)] border border-line bg-surface shadow-sm ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3.5 md:px-6">
        <h2 id={id} className="route-tick text-[18px] font-bold">
          {title}
        </h2>
        {actions}
      </div>
      <div className="p-4 md:p-6">{children}</div>
    </section>
  );
}

export const fmtDateTime = (iso: string) =>
  new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

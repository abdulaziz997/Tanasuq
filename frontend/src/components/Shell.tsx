import {
  Bot,
  ChevronsLeft,
  FileClock,
  Info,
  Languages,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  Moon,
  Search,
  Sun,
  TableProperties,
  TriangleAlert,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { href, useRoute } from '../router';
import { useFlashMessage, useSession } from '../session';
import { useBoolPref } from '../prefs';
import { setTheme, useTheme } from '../theme';
import { Dialog, Notice } from './ui';
import { BrandLogo } from './Brand';
import { getLocale, setLocale, T } from '../i18n';

const QuickSearch = lazy(() => import('./QuickSearch').then((m) => ({ default: m.QuickSearch })));


interface NavItem {
  path: string;
  label: string;
  Icon: typeof LayoutDashboard;
  primary?: boolean;
}

export function useNavItems(): NavItem[] {
  const { isAdmin } = useSession();
  return [
    { path: '/', label: T.shell.navMap, Icon: MapIcon, primary: true },
    { path: '/projects', label: isAdmin ? T.shell.navProjects : T.shell.navMyProjects, Icon: TableProperties, primary: true },
    { path: '/alerts', label: isAdmin ? T.shell.navAlerts : T.shell.navMyAlerts, Icon: TriangleAlert, primary: true },
    { path: '/assistant', label: T.shell.navAssistant, Icon: Bot },
    { path: '/audit', label: T.shell.navAudit, Icon: FileClock, primary: true },
    ...(isAdmin ? [{ path: '/accounts', label: T.shell.navAccounts, Icon: UsersRound }] : []),
    { path: '/account', label: T.shell.navAccount, Icon: UserRound },
    { path: '/about', label: T.shell.navAbout, Icon: Info },
  ];
}

const isActive = (current: string, path: string) => (path === '/' ? current === '/' : current === path || current.startsWith(`${path}/`));

/**
 * App shell: a light top bar (logo, search, account) and a small expandable icon rail.
 * The home map fills the space; other pages sit in a readable column.
 */
export function Shell({ children }: { children: ReactNode }) {
  const { user, isAdmin, logout, flash } = useSession();
  const flashMsg = useFlashMessage();
  const route = useRoute();
  const items = useNavItems();
  const [moreOpen, setMoreOpen] = useState(false);
  // Sidebar expansion is saved in the user's browser
  const [expanded, setExpanded] = useBoolPref('rail-expanded-v2', () => false);
  const [searchOpen, setSearchOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  const fullBleed = route.path === '/';

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    const t = setTimeout(() => mainRef.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }), 30);
    return () => clearTimeout(t);
  }, [route.path]);

  // Quick search shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const current = items.find((i) => isActive(route.path, i.path))?.label;
  const roleLabel = isAdmin ? T.shell.roleAdmin : T.shell.roleAgency(user.agency_name ?? '');

  return (
    <div className="min-h-dvh bg-canvas text-on-canvas">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[2000] focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:text-ink">
        {T.shell.skip}
      </a>

      <header className="no-print fixed inset-x-0 top-0 z-[1100] flex h-16 items-center gap-2 border-b sm:gap-3 border-line bg-chrome px-3 text-ink shadow-[0_1px_0_rgb(255_255_255/0.6)_inset] md:px-5">
        <a href={href('/')} className="flex shrink-0 items-center" aria-label={T.brand.homeAria}>
          <BrandLogo taglineClass="max-sm:hidden" />
        </a>
        <span aria-hidden className="hidden h-8 w-px bg-line xl:block" />
        <p className="hidden shrink-0 text-[15px] font-semibold whitespace-nowrap text-action-strong xl:block" data-testid="current-page">
          {current ?? T.shell.navMap}
        </p>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="mx-auto flex h-11 w-full min-w-0 max-w-xl items-center gap-2 max-[420px]:w-10 max-[420px]:shrink-0 max-[420px]:justify-center max-[420px]:px-0 rounded-[var(--radius-md)] border border-line bg-surface px-3 sm:px-3.5 text-start text-[14px] text-muted shadow-sm transition-colors duration-150 hover:border-accent hover:text-ink"
          aria-label={T.shell.searchAria}
          aria-keyshortcuts="Control+K"
        >
          <Search aria-hidden className="size-4 shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate max-[420px]:hidden xl:hidden">{T.shell.searchShort}</span>
          <span className="hidden min-w-0 flex-1 truncate xl:inline">{T.shell.searchPlaceholder}</span>
          <kbd className="hidden rounded-md border border-line px-1.5 text-[12px] text-muted lg:inline" dir="ltr">
            Ctrl K
          </kbd>
        </button>

        <LanguageToggle />
        <ThemeToggle />
        <div className="hidden shrink-0 items-center gap-3 lg:flex">
          <span aria-hidden className="h-8 w-px bg-line" />
          <div className="text-end">
            <p className="text-[14px] font-semibold"><bdi>{user.display_name}</bdi></p>
            <p className="text-[13px] text-muted">{roleLabel}</p>
          </div>
          <span className="flex size-10 items-center justify-center rounded-full bg-accent font-display text-[16px] font-bold text-white">{user.display_name.trim().charAt(0)}</span>
          <button
            type="button"
            onClick={() => void logout()}
            aria-label={T.shell.logout}
            title={T.shell.logout}
            className="inline-flex size-10 items-center justify-center rounded-[var(--radius-md)] text-muted hover:bg-rail hover:text-ink"
          >
            <LogOut aria-hidden className="size-[18px]" />
          </button>
        </div>
        <button type="button" onClick={() => setMoreOpen(true)} className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg hover:bg-rail lg:hidden" aria-label={T.shell.menu}>
          <Menu aria-hidden className="size-5" />
        </button>
      </header>

      {/* Sand icon rail on the left of the screen (inline end in RTL), full page height */}
      <nav
        aria-label={T.shell.sections}
        data-expanded={expanded}
        className={`no-print fixed end-0 top-16 bottom-0 z-[1050] hidden flex-col gap-1.5 border-s border-line bg-rail p-3 text-ink transition-[width,box-shadow] duration-250 ease-out motion-reduce:transition-none lg:flex ${expanded ? `w-60 ${fullBleed ? 'shadow-lg' : 'shadow-md'}` : 'w-[72px]'}`}
      >
        {items.map(({ path, label, Icon }) => {
          const active = isActive(route.path, path);
          return (
            <a
              key={path}
              href={href(path)}
              aria-current={active ? 'page' : undefined}
              aria-label={expanded ? undefined : label}
              className={`group relative flex h-12 shrink-0 items-center rounded-[var(--radius-md)] px-[13px] transition-[background-color,color,transform] duration-150 active:scale-[0.96] ${
                active ? 'bg-accent text-white shadow-[0_8px_16px_-8px_rgb(200_90_36/0.8)]' : 'text-ink-soft hover:bg-rail-hover hover:text-ink'
              }`}
            >
              <Icon aria-hidden className="size-[22px] shrink-0" strokeWidth={1.8} />
              {/* Label: fades smoothly in and out when expanding and collapsing */}
              <span aria-hidden={!expanded} className="rail-label text-[15px] font-semibold">
                {label}
              </span>
              {expanded ? null : (
                <span
                  role="tooltip"
                  className="pointer-events-none absolute end-full z-50 me-3 -translate-x-1 rounded-lg bg-charcoal px-3 py-1.5 text-[14px] font-semibold whitespace-nowrap text-white opacity-0 shadow-md transition-[opacity,transform] duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
                >
                  {label}
                </span>
              )}
            </a>
          );
        })}
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-pressed={expanded}
          aria-label={expanded ? T.shell.collapseRail : T.shell.expandRail}
          className="mt-auto flex h-12 shrink-0 items-center rounded-[var(--radius-md)] border border-line-strong px-[15px] text-ink-soft transition-[background-color,transform] duration-150 hover:bg-rail-hover hover:text-ink active:scale-[0.96]"
        >
          <ChevronsLeft aria-hidden className={`size-4 shrink-0 transition-transform duration-250 ltr:-scale-x-100 ${expanded ? 'rotate-180' : ''}`} />
          <span aria-hidden className="rail-label text-[14px]">
            {T.shell.collapse}
          </span>
        </button>
      </nav>

      {/* Content grows and shrinks with the sidebar instead of being covered by it */}
      <main id="main" ref={mainRef} className={`pt-16 transition-[padding] duration-250 ease-out motion-reduce:transition-none ${expanded && !fullBleed ? 'lg:pe-60' : 'lg:pe-[72px]'}`}>
        <div className={fullBleed ? '' : 'mx-auto w-full max-w-[1320px] px-4 pt-6 pb-28 md:px-8 lg:pt-8 lg:pb-14'}>
          {flashMsg ? (
            <div className={`no-print ${fullBleed ? 'fixed inset-x-3 top-[76px] z-[1040] mx-auto max-w-xl' : 'mb-4'}`}>
              <Notice
                kind={flashMsg.kind}
                action={
                  <button type="button" className="text-[14px] font-semibold underline" onClick={() => flash(null)}>
                    {T.common.hide}
                  </button>
                }
              >
                {flashMsg.text}
              </Notice>
            </div>
          ) : null}
          <div key={route.path} className="motion-safe:animate-page-in">
            {children}
          </div>
        </div>
      </main>

      <nav aria-label={T.shell.mainSections} className="no-print fixed inset-x-0 bottom-0 z-[1100] grid grid-cols-5 border-t border-line bg-chrome pb-[env(safe-area-inset-bottom)] text-ink lg:hidden">
        {items
          .filter((i) => i.primary)
          .map(({ path, label, Icon }) => (
            <a
              key={path}
              href={href(path)}
              aria-current={isActive(route.path, path) ? 'page' : undefined}
              className="relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-center text-[12px] leading-tight text-muted aria-[current=page]:font-semibold aria-[current=page]:text-action-strong"
            >
              {isActive(route.path, path) ? <span aria-hidden className="absolute inset-x-5 top-0 h-[3px] rounded-full bg-accent" /> : null}
              <Icon aria-hidden className="size-5" />
              {label}
            </a>
          ))}
        <button type="button" onClick={() => setMoreOpen(true)} className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-[12px] text-muted">
          <Menu aria-hidden className="size-5" />
          {T.shell.more}
        </button>
      </nav>

      <Dialog open={moreOpen} onClose={() => setMoreOpen(false)} title={T.shell.menu} description={`${user.display_name} — ${roleLabel}`}>
        <nav aria-label={T.shell.allSections} className="flex flex-col gap-1">
          {items.map(({ path, label, Icon }) => (
            <a
              key={path}
              href={href(path)}
              onClick={() => setMoreOpen(false)}
              aria-current={isActive(route.path, path) ? 'page' : undefined}
              className="flex min-h-12 items-center gap-3 rounded-lg px-3 text-[16px] hover:bg-line-soft aria-[current=page]:bg-action-bg aria-[current=page]:font-semibold aria-[current=page]:text-action-strong"
            >
              <Icon aria-hidden className="size-5" />
              {label}
            </a>
          ))}
          <LanguageToggle inMenu />
          <ThemeToggle inMenu />
          <button type="button" onClick={() => void logout()} className="mt-2 flex min-h-12 items-center gap-3 rounded-lg px-3 text-[16px] text-high hover:bg-high-bg">
            <LogOut aria-hidden className="size-5" />
            {T.shell.logout}
          </button>
        </nav>
      </Dialog>

      {searchOpen ? (
        <Suspense fallback={null}>
          <QuickSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}

/** Theme toggle: light by default; dark is optional and saved in this browser */
export function ThemeToggle({ inMenu = false }: { inMenu?: boolean }) {
  const theme = useTheme();
  const dark = theme === 'dark';
  const label = dark ? T.shell.toLight : T.shell.toDark;
  if (inMenu) {
    return (
      <button type="button" onClick={() => setTheme(dark ? 'light' : 'dark')} className="flex min-h-12 items-center gap-3 rounded-lg px-3 text-[16px] hover:bg-line-soft">
        {dark ? <Sun aria-hidden className="size-5" /> : <Moon aria-hidden className="size-5" />}
        {dark ? T.shell.light : T.shell.dark}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      aria-label={label}
      title={label}
      className="hidden size-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-muted hover:bg-rail hover:text-ink lg:inline-flex"
    >
      {dark ? <Sun aria-hidden className="size-[18px]" /> : <Moon aria-hidden className="size-[18px]" />}
    </button>
  );
}

/**
 * Language toggle: Arabic (default, RTL) / English (LTR). Saved in this browser,
 * and kept across refresh, sign-in and sign-out. The button shows the other language's name in that language.
 */
export function LanguageToggle({ inMenu = false, onDark = false }: { inMenu?: boolean; onDark?: boolean }) {
  const next = getLocale() === 'ar' ? 'en' : 'ar';
  const label = T.shell.otherLangName;
  if (inMenu) {
    return (
      <button type="button" onClick={() => setLocale(next)} className="flex min-h-12 items-center gap-3 rounded-lg px-3 text-[16px] hover:bg-line-soft" data-testid="lang-toggle-menu">
        <Languages aria-hidden className="size-5" />
        <span lang={T.shell.otherLangCode}>{label}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setLocale(next)}
      aria-label={T.shell.switchLang}
      title={T.shell.switchLang}
      data-testid="lang-toggle"
      className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border px-2.5 text-[14px] font-semibold sm:px-3 transition-[background-color,transform] duration-150 active:scale-[0.97] ${
        onDark ? 'border-white/25 text-white hover:bg-white/10' : 'border-line bg-surface text-ink shadow-sm hover:bg-rail'
      }`}
    >
      <Languages aria-hidden className="size-4 shrink-0 text-accent max-[420px]:hidden" />
      <span lang={T.shell.otherLangCode} className="max-sm:hidden">
        {label}
      </span>
      <span lang={T.shell.otherLangCode} className="sm:hidden">
        {T.shell.otherLangShort}
      </span>
    </button>
  );
}

import { lazy, Suspense } from 'react';
import { Shell } from './components/Shell';
import { LoadingBlock } from './components/ui';
import { AboutPage } from './pages/AboutPage';
import { TypePreviewPage } from './pages/TypePreviewPage';
import { AccountPage } from './pages/AccountPage';
import { AlertsPage } from './pages/AlertsPage';
import { AuditPage } from './pages/AuditPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { useRoute } from './router';
import { SessionProvider, useSession, useSessionLoader } from './session';
import { T } from './i18n';

// Less frequently used pages are loaded on demand
const AccountsPage = lazy(() => import('./pages/AccountsPage').then((m) => ({ default: m.AccountsPage })));
const AssistantPage = lazy(() => import('./pages/AssistantPage').then((m) => ({ default: m.AssistantPage })));
const ImportDocumentPage = lazy(() => import('./pages/ImportDocumentPage').then((m) => ({ default: m.ImportDocumentPage })));
const ProjectViewPage = lazy(() => import('./pages/ProjectViewPage').then((m) => ({ default: m.ProjectViewPage })));
const ReportPage = lazy(() => import('./pages/ReportPage').then((m) => ({ default: m.ReportPage })));

export function App() {
  const { state, signedIn, signedOut } = useSessionLoader();
  if (state.status === 'loading') {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <LoadingBlock className="h-24 w-full max-w-sm" label={T.app.checkingSession} />
      </div>
    );
  }
  if (state.status === 'anonymous') return <LoginPage onSignedIn={signedIn} initialError={state.error} />;
  return (
    <SessionProvider user={state.user} ai={state.ai} onSignedOut={signedOut}>
      <Routes />
    </SessionProvider>
  );
}

function Routes() {
  const { path } = useRoute();
  const { isAdmin } = useSession();
  if (path === '/report') {
    return (
      <Suspense fallback={<LoadingBlock />}>
        <ReportPage />
      </Suspense>
    );
  }
  let page;
  switch (path) {
    case '/':
      page = <DashboardPage />;
      break;
    case '/projects':
      page = <ProjectsPage />;
      break;
    case '/projects/view':
      page = <ProjectViewPage />;
      break;
    case '/projects/import-document':
      page = <ImportDocumentPage />;
      break;
    case '/alerts':
      page = <AlertsPage />;
      break;
    case '/assistant':
      page = <AssistantPage />;
      break;
    case '/audit':
      page = <AuditPage />;
      break;
    case '/accounts':
      page = isAdmin ? <AccountsPage /> : <NotFound />;
      break;
    case '/account':
      page = <AccountPage />;
      break;
    case '/about':
      page = <AboutPage />;
      break;
    case '/about/type':
      page = <TypePreviewPage />;
      break;
    default:
      page = <NotFound />;
  }
  return (
    <Shell>
      <Suspense fallback={<LoadingBlock />}>{page}</Suspense>
    </Shell>
  );
}

function NotFound() {
  return (
    <div className="flex flex-col gap-3">
      <h1 tabIndex={-1} className="text-[26px] font-bold outline-none">
        {T.app.notFound}
      </h1>
      <p className="text-muted">
        {T.app.notFoundBody}{' '}
        <a className="font-semibold text-action-strong underline" href="#/">
          {T.app.backHome}
        </a>
      </p>
    </div>
  );
}

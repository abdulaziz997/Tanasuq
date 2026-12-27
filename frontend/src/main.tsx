import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import './generated/thmanyah.css';
import './index.css';
import { App } from './App';
import { initLocale, useLocale } from './i18n';
import { initTheme } from './theme';

initTheme();
initLocale();

/** Changing the language remounts the app: strings are read again and server data is fetched in the UI language */
function Root() {
  const locale = useLocale();
  return <App key={locale} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);

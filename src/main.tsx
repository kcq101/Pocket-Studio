import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700-italic.css';
import '@fontsource/barlow-condensed/800-italic.css';
import '@fontsource/share-tech-mono/400.css';
import './index.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline support: register the service worker in production builds when
// running top-level (not inside an embedding iframe).
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.top === window.self) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}

// Diagnostics hook used by automated tests.
import { engine } from './engine/engine';
import * as store from './state/store';
import * as studio from './studio';
import * as exporter from './engine/exporter';
import { peakOf } from './engine/mixer';
(window as unknown as { __ps: unknown }).__ps = { engine, useStudio: store.useStudio, store, studio, exporter, peakOf };

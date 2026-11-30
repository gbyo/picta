/** Controller entry point: install the platform, start the runtime, render. */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { hostKind } from '@app/hosts/detect';
import './styles/app.css';
import { App } from './App';
import { boot, install } from './boot';
import { setState } from './state/store';
import { storedTheme } from './actions/ui';
import { notify } from './actions/notify';

async function start(): Promise<void> {
  const host = hostKind();
  const platform =
    host === 'wails'
      ? (await import('./platform/wails')).createWailsPlatform()
      : host === 'tauri'
        ? (await import('./platform/tauri')).createTauriPlatform()
        : (await import('./platform/demo')).createDemoPlatform();
  install(platform);
  setState({ theme: storedTheme() });
  document.documentElement.dataset['theme'] = storedTheme();

  const root = document.getElementById('root');
  if (!root) throw new Error('Missing #root');
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  try {
    const dispose = await boot();
    import.meta.hot?.dispose(dispose);
  } catch (error) {
    notify.error('Picta could not finish starting', String(error));
  }
}

void start();

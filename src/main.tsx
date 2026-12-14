import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installDiagnostics } from './diagnostics';
import { initPwa } from './pwa';
import { initInstall } from './install';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './index.css';

installDiagnostics();
initInstall();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

initPwa();

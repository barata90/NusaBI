import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { rematerializeTables } from './app/actions';
import { initHistory } from './app/history';
import { loadPublication, usePublishStore } from './app/publish';
import { ErrorBoundary } from './ui/common/ErrorBoundary';
import './index.css';

initHistory({ rematerialize: rematerializeTables });

// Tulisan pembuka dari index.html tetap terlihat sampai jelas apa yang dibuka: laporan terbitan, server tim, atau penyuntingnya.
const stop = usePublishStore.subscribe(({ status }) => {
  if (status === 'checking') return;
  stop();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary scope="app">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
});
void loadPublication();

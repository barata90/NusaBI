import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { rematerializeTables } from './app/actions';
import { initHistory } from './app/history';
import { ErrorBoundary } from './ui/common/ErrorBoundary';
import './index.css';

initHistory({ rematerialize: rematerializeTables });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { rematerializeTables } from './app/actions';
import { initHistory } from './app/history';
import './index.css';

initHistory({ rematerialize: rematerializeTables });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

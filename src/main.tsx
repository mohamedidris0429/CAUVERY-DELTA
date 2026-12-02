import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initMapsQuotaGuard } from './lib/initMapsQuotaGuard.ts';
import App from './App.tsx';
import './index.css';

initMapsQuotaGuard();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

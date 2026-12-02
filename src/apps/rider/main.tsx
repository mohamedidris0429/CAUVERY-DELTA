import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initMapsQuotaGuard } from '../../lib/initMapsQuotaGuard.ts';
import RiderApp from './RiderApp.tsx';
import '../../index.css';

initMapsQuotaGuard();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RiderApp />
  </StrictMode>
);

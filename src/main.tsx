import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Demo Key (Case A) Google Maps Platform quota exhaustion listeners
(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded', { detail: 'gm_authFailure' }));
};

const origErr = console.error;
console.error = (...args: unknown[]) => {
  const msg = args.map((a) => String(a)).join(' ');
  if (/Quota|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED|429/i.test(msg)) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded', { detail: msg }));
  }
  origErr.apply(console, args);
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

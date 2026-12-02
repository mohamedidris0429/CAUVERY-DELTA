let initialized = false;

export function initMapsQuotaGuard(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  try {
    let currentFetch = window.fetch;
    Object.defineProperty(window, 'fetch', {
      get() {
        return currentFetch;
      },
      set(fn) {
        currentFetch = fn;
      },
      configurable: true,
      enumerable: true,
    });
  } catch (_) {}

  window.addEventListener(
    'error',
    (e) => {
      if (e && e.message && e.message.includes('Cannot set property fetch of #<Window>')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true
  );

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
}

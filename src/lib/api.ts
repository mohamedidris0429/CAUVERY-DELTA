export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
  if (configured.trim()) {
    return configured.trim().replace(/\/$/, '');
  }

  // If running inside Capacitor webview on native Android (capacitor: or localhost with standard webview scheme)
  if (
    typeof window !== 'undefined' &&
    (window.location.protocol === 'capacitor:' ||
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() ||
      (window.location.hostname === 'localhost' && (window.location.port === '' || window.location.port === '80' || window.location.port === '443')))
  ) {
    const defaultHost =
      (import.meta.env.VITE_APP_URL as string | undefined) ||
      'https://ais-dev-vn3scwxm7potltluqhlzun-403695993232.asia-east1.run.app';
    return defaultHost.trim().replace(/\/$/, '');
  }

  return '';
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

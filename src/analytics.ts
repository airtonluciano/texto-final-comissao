/**
 * Inicialização do Google Tag Manager (GTM-M6RZP745) com detecção de modo PWA vs. navegador.
 * Mantido em módulo TypeScript para evitar `script-src 'unsafe-inline'` na CSP.
 */

type AppAccessMode = 'pwa' | 'browser';

declare global {
  interface Window {
    dataLayer: Array<Record<string, unknown> | IArguments>;
    gtag?: (...args: unknown[]) => void;
  }
}

export function detectAppAccessMode(): AppAccessMode {
  if (typeof window === 'undefined') return 'browser';
  const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const isIosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  const isAndroidApp =
    typeof document !== 'undefined' && document.referrer.startsWith('android-app://');

  return isStandalone || isIosStandalone || isAndroidApp ? 'pwa' : 'browser';
}

export function initAnalytics(): void {
  if (typeof window === 'undefined') return;

  const accessMode = detectAppAccessMode();
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer.push(arguments);
  };

  window.dataLayer.push({
    'gtm.start': Date.now(),
    event: 'gtm.js',
    app_mode: accessMode,
  });

  window.addEventListener('appinstalled', () => {
    window.dataLayer.push({
      event: 'pwa_installed',
      app_mode: 'pwa',
    });
  });
}

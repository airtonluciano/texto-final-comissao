/**
 * Inicialização direta do Google Analytics 4 (gtag.js — G-B79RM3XZFB)
 * com detecção de modo PWA instalada vs. acesso direto no navegador.
 * Mantido em módulo TypeScript para evitar `script-src 'unsafe-inline'` na CSP.
 */

const GA_MEASUREMENT_ID = 'G-B79RM3XZFB';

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
  function gtag(..._args: unknown[]) {
    // O gtag.js exige que o objeto `arguments` seja inserido em `dataLayer`.
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer.push(arguments);
  }
  window.gtag = gtag;

  gtag('js', new Date());
  gtag('set', {
    app_mode: accessMode,
  });
  gtag('config', GA_MEASUREMENT_ID, {
    send_page_view: false,
  });
  gtag('event', 'page_view', {
    app_mode: accessMode,
  });

  window.addEventListener('appinstalled', () => {
    gtag('set', { app_mode: 'pwa' });
    gtag('event', 'pwa_installed', {
      app_mode: 'pwa',
    });
  });
}

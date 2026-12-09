import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'Consolidador Legislativo LC 95/98',
        short_name: 'Consolidador LC95',
        description:
          'Consolidador determinístico de textos finais para proposições legislativas conforme a Lei Complementar nº 95/1998. 100% offline-first com Trava Verbatim.',
        theme_color: '#14263c',
        background_color: '#f6f7f9',
        display: 'standalone',
        lang: 'pt-BR',
        icons: [
          {
            src: 'icons/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});

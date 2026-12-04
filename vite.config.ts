import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Relative base keeps the compiled docs working from any GitHub Pages project
// path (for example /critical-mass/ or /critical-mass-web-port/).
export default defineConfig({
  base: './',
  build: {
    outDir: 'docs',
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Critical Mass',
        short_name: 'Critical Mass',
        description:
          'Critical Mass 1.0 - the 1992 Macintosh board game by Steve Budrys',
        display: 'fullscreen',
        orientation: 'any',
        background_color: '#000000',
        theme_color: '#000000',
        icons: [
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
        ],
      },
      workbox: {
        globPatterns: [
          '**/*.{js,css,html,png,ico,webmanifest,wav,json,ttf,svg}',
        ],
        navigateFallback: null,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});

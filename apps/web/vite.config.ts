import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './', // relative URLs work on any web path and inside Capacitor
  build: { rollupOptions: { input: ['index.html', 'mites.html', 'wasteland.html'] } }, // the game, the test page for mites (D71), and the new game (D72)
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // main.ts registers it, on the web only
      workbox: { globPatterns: ['**/*.{js,css,html,webp,svg}'] }, // the art too, so that it shows offline
      includeAssets: ['apple-touch-icon.png', 'icon.svg'],
      manifest: {
        name: 'Hex Tycoon (prototype)',
        short_name: 'Hex Tycoon',
        description: 'Working codename. Phase 1 prototype.',
        display: 'standalone',
        background_color: '#14181a',
        theme_color: '#14181a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
});

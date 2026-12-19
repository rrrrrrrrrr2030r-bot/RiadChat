import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { type Plugin, type UserConfigExport } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const viteConfigFn = ({ command }: { command: string }) => {
  const isBuild = command === 'build';

  const devPwaStubPlugin: Plugin = {
    name: 'dev-pwa-virtual-stub',
    resolveId(id: string) {
      if (id === 'virtual:pwa-register') {
        return '\0virtual:pwa-register';
      }
      return null;
    },
    load(id: string) {
      if (id === '\0virtual:pwa-register') {
        return 'export function registerSW() { return async () => {}; }\n';
      }
      return null;
    },
  };

  return {
    plugins: [
      react(),
      tailwindcss(),
      isBuild
        ? VitePWA({
            registerType: 'autoUpdate',
            // Slice 23: manifest icons are install-time assets, not
            // boot assets — keep them out of the precache download.
            includeManifestIcons: false,
            // Slice 23: no includeAssets — it duplicated glob entries in
            // the precache manifest (45 entries, 8 duplicates) and forced
            // install icons into the install download. Icons/legal pages
            // are fetched on demand; the shell below is all boot needs.
            manifest: {
              id: '/',
              name: 'مرح | Marah — غرف صوتية وألعاب وهدايا',
              short_name: 'مرح',
              description: 'غرف صوتية ترفيهية مباشرة، ألعاب اجتماعية جماعية، هدايا وفعاليات وشحن عملات عبر متجر التطبيقات عند توفره.',
              lang: 'ar',
              dir: 'rtl',
              theme_color: '#09071A',
              background_color: '#09071A',
              display: 'standalone',
              display_override: ['standalone', 'minimal-ui'],
              prefer_related_applications: false,
              categories: ['entertainment', 'social', 'games'],
              orientation: 'portrait',
              start_url: '/',
              scope: '/',
              icons: [
                {
                  src: '/icon.svg',
                  sizes: 'any',
                  type: 'image/svg+xml',
                  purpose: 'any',
                },
                {
                  src: '/pwa-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
              shortcuts: [
                {
                  name: 'الغرف الصوتية',
                  short_name: 'الغرف',
                  description: 'افتح قائمة الغرف الترفيهية المباشرة',
                  url: '/?tab=rooms',
                  icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
                },
                {
                  name: 'صالة الألعاب',
                  short_name: 'الألعاب',
                  description: 'افتح الألعاب الاجتماعية الجماعية',
                  url: '/?tab=games',
                  icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
                },
                {
                  name: 'المحفظة والشحن',
                  short_name: 'المحفظة',
                  description: 'افتح المحفظة وباقات الشحن المدفوعة',
                  url: '/?tab=wallet',
                  icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
                },
              ],
            },
            workbox: {
              // Slice 19: Web Push display/click handler (public/push-sw.js).
              importScripts: ['push-sw.js'],
              cleanupOutdatedCaches: true,
              skipWaiting: true,
              clientsClaim: true,
              // Slice 23 (weak networks): precache ONLY the boot shell —
              // entry chunk, vendor chunks, CSS, identity SVGs, legal
              // pages. Lazy screens/modals (games, tables, coin games,
              // owner SystemView with recharts, profile, wallet...) are
              // NOT downloaded at install; they load on first open and
              // are then runtime-cached below (hashed = immutable), so
              // repeat visits and offline-after-first-use still work.
              // Before: 45 entries / 2317.84 KiB. Install icons
              // (pwa-512/maskable/apple/favicon) are fetched by the
              // browser only when installing, never at boot.
              // vite-plugin-pwa always adds manifest.webmanifest itself
              // (same url+revision); listing it here too duplicated the
              // precache entry (17 entries, 16 unique). Keep it out.
              globPatterns: [
                'index.html',
                'assets/index-*.js',
                'assets/index-*.css',
                'assets/vendor-*.js',
                'assets/rolldown-runtime-*.js',
                'assets/workbox-window*.js',
                'icon.svg',
                'coin.svg',
                'privacy.html',
                'terms.html',
                'delete-account.html',
                'push-sw.js',
              ],
              navigateFallbackDenylist: [/^\/api\//, /^\/ws/, /^\/\.well-known\//, /^\/(privacy|terms|delete-account)\.html$/],
              maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
              runtimeCaching: [
                {
                  // Slice 23: lazy hashed chunks (screens/game modals)
                  // cache after first real open, never at install.
                  // Content-hashed names are immutable, so CacheFirst
                  // is safe; a new deploy has new names. The precached
                  // shell matches the precache route first.
                  urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
                    sameOrigin && /^\/assets\/[^/]+\.(?:js|css)$/.test(url.pathname),
                  handler: 'CacheFirst',
                  options: {
                    cacheName: 'riadchat-lazy-chunks',
                    expiration: {
                      maxEntries: 60,
                      maxAgeSeconds: 60 * 60 * 24 * 30,
                    },
                    cacheableResponse: { statuses: [0, 200] },
                  },
                },
                {
                  // Same-origin photos/covers: cache after first real use,
                  // never during install. API/WS are not matched here.
                  urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
                    sameOrigin && /\.(?:png|jpe?g|webp|svg)$/i.test(url.pathname),
                  handler: 'StaleWhileRevalidate',
                  options: {
                    cacheName: 'riadchat-images',
                    expiration: {
                      maxEntries: 80,
                      maxAgeSeconds: 60 * 60 * 24 * 30,
                    },
                    cacheableResponse: { statuses: [0, 200] },
                  },
                },
                {
                  urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                  handler: 'CacheFirst',
                  options: {
                    cacheName: 'google-fonts-cache',
                    expiration: {
                      maxEntries: 10,
                      maxAgeSeconds: 60 * 60 * 24 * 365,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
                {
                  urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                  handler: 'CacheFirst',
                  options: {
                    cacheName: 'gstatic-fonts-cache',
                    expiration: {
                      maxEntries: 10,
                      maxAgeSeconds: 60 * 60 * 24 * 365,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
              ],
            },
            devOptions: {
              enabled: false,
              type: 'module',
            },
          })
        : devPwaStubPlugin,
    ],
    build: {
      // Lazy screens already split the app; vendor chunks keep the shell
      // cacheable across releases and make oversized chunks visible.
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
              return 'vendor-react';
            }
            if (id.includes('@tanstack/react-query')) return 'vendor-query';
            if (id.includes('motion')) return 'vendor-motion';
            if (id.includes('lucide-react')) return 'vendor-icons';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
};

export default viteConfigFn as unknown as UserConfigExport;

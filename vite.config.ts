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
            includeAssets: [
              'favicon.ico',
              'apple-touch-icon.png',
              'pwa-192x192.png',
              'pwa-512x512.png',
              'pwa-maskable-512x512.png',
                          ],
            manifest: {
              id: '/',
              name: 'رياض شات | غرف صوتية وألعاب وهدايا',
              short_name: 'رياض شات',
              description: 'غرف صوتية ترفيهية مباشرة، ألعاب اجتماعية جماعية، هدايا وفعاليات وشحن عملات مدفوع.',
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
              cleanupOutdatedCaches: true,
              skipWaiting: true,
              clientsClaim: true,
              // Precache only the app shell. Photos/covers are runtime-cached
              // below; precaching every image made installs tens of MB.
              globPatterns: [
                'index.html',
                'manifest.webmanifest',
                'assets/*.js',
                'assets/*.css',
                'favicon.ico',
                'apple-touch-icon.png',
                'pwa-192x192.png',
                'pwa-512x512.png',
                'pwa-maskable-512x512.png',
                'icon.svg',
                'privacy.html',
                'terms.html',
                'delete-account.html',
              ],
              navigateFallbackDenylist: [/^\/api\//, /^\/ws/, /^\/\.well-known\//, /^\/(privacy|terms|delete-account)\.html$/],
              maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
              runtimeCaching: [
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

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

const PWA_ICONS = [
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
];

export default defineConfig(({command, mode}) => {
  const rawEnvMode = (process.env.VITE_APP_MODE || '').trim().toLowerCase();
  const isAdminMode = mode === 'admin' || rawEnvMode === 'admin';
  const resolvedAppMode = isAdminMode
    ? 'admin'
    : rawEnvMode === 'hybrid'
      ? 'hybrid'
      : command === 'build'
        ? 'public'
        : rawEnvMode || 'dev';

  return {
    define: {
      'import.meta.env.VITE_APP_MODE': JSON.stringify(resolvedAppMode),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.ico',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: isAdminMode
          ? {
              id: '/admin-desktop',
              name: 'Nostaldern Admin Studio',
              short_name: 'NL Admin',
              description:
                'Phần mềm quản trị Desktop dành riêng cho Nostaldern Studio — Quản lý đơn chụp, Google Drive 5 TB và Hộp thư Chat trực tiếp.',
              theme_color: '#1A432E',
              background_color: '#F7F5F0',
              display: 'standalone',
              start_url: '/?mode=admin',
              scope: '/',
              icons: PWA_ICONS,
            }
          : {
              id: '/',
              name: 'Nostaldern Photography',
              short_name: 'Nostaldern',
              description:
                'Đặt lịch chụp ảnh học sinh – sinh viên tại Châu Thành & Long Xuyên, nhận ảnh Google Drive 5 TB và Chat trực tiếp với Studio.',
              theme_color: '#1A432E',
              background_color: '#F7F5F0',
              display: 'standalone',
              start_url: '/',
              scope: '/',
              icons: PWA_ICONS,
            },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          navigateFallbackDenylist: [/^\/api\//],
          // Precache only core app shell & small icons; large showcase images load lazily via CacheFirst runtimeCaching
          globPatterns: ['**/*.{js,css,html,ico,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /\/assets\/.*\.(?:png|jpe?g|webp|avif)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'nostaldern-local-images',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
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
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      sourcemap: false,
      minify: 'oxc',
      rollupOptions: {
        treeshake:
          command === 'build'
            ? {
                manualPureFunctions: ['console.log', 'console.debug', 'console.info'],
              }
            : undefined,
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('firebase/firestore') || id.includes('@firebase/firestore')) {
              return 'vendor-firestore';
            }
            if (id.includes('firebase') || id.includes('@firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('jspdf')) {
              return 'vendor-jspdf';
            }
            if (id.includes('html2canvas')) {
              return 'vendor-html2canvas';
            }
            if (id.includes('canvg') || id.includes('rgbcolor') || id.includes('stackblur')) {
              return 'vendor-canvg';
            }
            if (id.includes('lucide-react') || id.includes('qrcode') || id.includes('client-zip')) {
              return 'vendor-ui';
            }
            if (id.includes('react-dom') || id.includes('/react/')) {
              return 'vendor-react';
            }
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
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
});


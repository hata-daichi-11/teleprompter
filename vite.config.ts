import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: '一文字プロンプター',
        short_name: '一文字',
        description: '動画面接・自己PR動画のための一文字表示型テレプロンプター',
        lang: 'ja',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#000000',
        theme_color: '#000000',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // 形態素解析の辞書（合計約 17MB）もオフライン用に事前キャッシュする
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}', 'dict/*.dat.gz'],
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        navigateFallback: 'index.html',
        // 単体 HTML 版（約 23MB）はキャッシュせず、そのまま配信・ダウンロードさせる
        navigateFallbackDenylist: [/teleprompter\.html$/],
        globIgnores: ['**/teleprompter.html'],
      },
    }),
  ],
  worker: { format: 'es' },
  optimizeDeps: {
    include: ['kuromoji/src/Tokenizer.js', 'kuromoji/src/dict/DynamicDictionaries.js'],
  },
  build: { target: ['es2020', 'safari14'], chunkSizeWarningLimit: 1500 },
});

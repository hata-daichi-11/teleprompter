// 単体 HTML 版（teleprompter.html）のビルド設定。
// JS・CSS・Web Worker をすべて 1 つの HTML に埋め込む。辞書は scripts/build-single.mjs で追加する。
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { APP_DEFINES } from './build-info.config';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  define: {
    ...APP_DEFINES,
    'import.meta.env.VITE_SINGLE_FILE': JSON.stringify('true'),
  },
  resolve: {
    alias: [
      // Worker を Blob URL から起動する版に差し替え
      { find: './createWorker', replacement: r('./src/analysis/createWorker.single.ts') },
      // Service Worker は使わない
      { find: 'virtual:pwa-register', replacement: r('./src/pwa-stub.ts') },
    ],
  },
  // クラシック Worker（Blob URL から起動しやすく、古いブラウザでも動く）
  worker: { format: 'iife' },
  build: {
    outDir: 'dist-single',
    emptyOutDir: true,
    target: ['es2020', 'safari14'],
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 5000,
    cssCodeSplit: false,
  },
});

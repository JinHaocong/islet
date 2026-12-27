import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { bridge } from './dev/bridge';

export default defineConfig({
  plugins: [react(), bridge()],
  server: { host: '127.0.0.1' },
  // 只在 Islet 自己的 Chromium 里运行，不需要兼容旧浏览器。
  build: { target: 'esnext', chunkSizeWarningLimit: 2000 },
});

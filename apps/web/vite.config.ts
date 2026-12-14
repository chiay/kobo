import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          const normalized = id.replaceAll('\\', '/');
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          if (normalized.includes('/node_modules/lucide-react/')) {
            return 'icons-vendor';
          }
          if (
            normalized.includes('/node_modules/i18next/') ||
            normalized.includes('/node_modules/react-i18next/')
          ) {
            return 'i18n-vendor';
          }
          if (
            normalized.includes('/node_modules/react-markdown/') ||
            normalized.includes('/node_modules/remark-') ||
            normalized.includes('/node_modules/rehype-') ||
            normalized.includes('/node_modules/mdast-') ||
            normalized.includes('/node_modules/micromark') ||
            normalized.includes('/node_modules/unist-') ||
            normalized.includes('/node_modules/unified/') ||
            normalized.includes('/node_modules/hast-')
          ) {
            return 'markdown-vendor';
          }
          if (normalized.includes('/node_modules/zod/')) {
            return 'zod-vendor';
          }
          if (normalized.includes('/node_modules/axios/')) {
            return 'http-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/mcp': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
});

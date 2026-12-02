import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'captain-dist-finalize',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist-captain');
          const entryHtml = path.join(distDir, 'captain.html');
          const indexHtml = path.join(distDir, 'index.html');
          if (fs.existsSync(entryHtml)) {
            fs.renameSync(entryHtml, indexHtml);
          }
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      outDir: 'dist-captain',
      emptyOutDir: true,
      rollupOptions: {
        input: path.resolve(__dirname, 'captain.html'),
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    define: {
      __APP_PORTAL__: JSON.stringify('captain'),
    },
  };
});

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

function normalizeBasePath(raw?: string): string {
  const trimmed = (raw || '/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export default defineConfig(() => {
  const base = normalizeBasePath(process.env.VITE_BASE_PATH);

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'crucible-pwa-subpath-finalize',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          if (!fs.existsSync(distDir)) return;

          // Rewrite manifest.webmanifest to match resolved deployment base path
          const manifestPath = path.join(distDir, 'manifest.webmanifest');
          if (fs.existsSync(manifestPath)) {
            const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            manifest.id = base === '/' ? '/crucible-inbox/' : base;
            manifest.start_url = base;
            manifest.scope = base;
            if (Array.isArray(manifest.icons)) {
              manifest.icons = manifest.icons.map((icon: { src?: string }) => ({
                ...icon,
                src: typeof icon.src === 'string' ? icon.src.replace(/^\/+/, '') : icon.src,
              }));
            }
            if (manifest.share_target && typeof manifest.share_target === 'object') {
              manifest.share_target.action = `${base}share-target`;
            }
            fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
          }

          // SPA fallback copy for GitHub Pages
          const indexPath = path.join(distDir, 'index.html');
          const notFoundPath = path.join(distDir, '404.html');
          if (fs.existsSync(indexPath)) {
            fs.copyFileSync(indexPath, notFoundPath);
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
  };
});

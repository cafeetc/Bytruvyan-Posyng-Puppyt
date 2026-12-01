import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {viteSingleFile} from 'vite-plugin-singlefile';

export default defineConfig(() => {
  return {
    base: './',
    build: {
      assetsInlineLimit: 100000000,
      cssCodeSplit: false,
    },
    plugins: [
      react(),
      tailwindcss(),
      viteSingleFile(),
      {
        name: 'local-taffy-report',
        configureServer(server) {
          const directory = path.join(server.config.root, '.taffy');
          server.watcher.unwatch(directory);
          server.middlewares.use('/api/taffy/findings', async (req, res) => {
            const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');
            const origin = req.headers.origin;
            if (!local || req.method !== 'POST' || origin !== 'http://' + req.headers.host ||
                req.headers['content-type'] !== 'application/json') {
              res.writeHead(403).end();
              return;
            }
            try {
              let body = '';
              for await (const chunk of req) {
                body += chunk;
                if (Buffer.byteLength(body) > 524288) { res.writeHead(413).end(); return; }
              }
              const record = JSON.parse(body);
              if (!record.actual?.joints || !record.start?.joints || typeof record.reason !== 'string') {
                res.writeHead(400).end();
                return;
              }
              fs.mkdirSync(directory, { recursive: true });
              fs.appendFileSync(path.join(directory, 'findings.jsonl'), JSON.stringify(record) + '\n');
              res.writeHead(201).end();
            } catch { res.writeHead(500).end(); }
          });
        },
      },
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
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

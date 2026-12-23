import fs from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Reads .env and .env.local directly from disk (.env.local takes priority), avoiding stale process.env caching in Vite loadEnv. */
function readDiskEnvFiles(rootDir: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(rootDir, filename);
    if (!fs.existsSync(filePath)) continue;
    for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      result[key] = val;
    }
  }
  return result;
}

/**
 * Dev-only Vite middleware that executes Vercel serverless handlers under /api/*
 * so `npm run dev` can run `/api/ai` and `/api/ai-execute` locally with `.env` / `.env.local`.
 * Never ships to production and never exposes non-VITE_ env vars to the browser.
 */
function localApiDevPlugin(): Plugin {
  return {
    name: 'local-api-dev-middleware',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url || '/').split('?')[0];
        let targetModule: string | null = null;
        if (pathname === '/api/ai') targetModule = '/api/ai.ts';
        else if (pathname === '/api/ai-execute') targetModule = '/api/ai-execute.ts';
        else if (pathname === '/api/ai-conversations') targetModule = '/api/ai-conversations.ts';
        else if (pathname === '/api/ai-gateway-sync') targetModule = '/api/ai-gateway-sync.ts';
        else if (pathname === '/api/crm' || pathname.startsWith('/api/crm/')) targetModule = '/api/crm.ts';
        if (!targetModule) return next();

        try {
          // Always read latest .env / .env.local directly from disk (avoids stale process.env in long-lived dev server)
          const env = readDiskEnvFiles(process.cwd());
          for (const [k, v] of Object.entries(env)) {
            if (
              !process.env[k] ||
              k.startsWith('GEMINI_') ||
              k.startsWith('CRM_') ||
              k.startsWith('AI_') ||
              k.startsWith('VITE_') ||
              k.startsWith('SUPABASE_')
            ) {
              process.env[k] = v;
            }
          }

          const mod = await server.ssrLoadModule(targetModule);
          const handler = mod.default;
          if (typeof handler !== 'function') {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: `Invalid handler in ${targetModule}` }));
            return;
          }

          // Attach Vercel/Express-style response helpers
          const vercelRes: any = res;
          vercelRes.status = (code: number) => {
            res.statusCode = code;
            return vercelRes;
          };
          vercelRes.json = (data: unknown) => {
            if (!res.headersSent) {
              res.setHeader('Content-Type', 'application/json');
            }
            res.end(JSON.stringify(data));
            return vercelRes;
          };
          vercelRes.send = (data: unknown) => {
            res.end(typeof data === 'string' ? data : JSON.stringify(data));
            return vercelRes;
          };

          await handler(req, vercelRes);
        } catch (err: any) {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
          }
          res.end(JSON.stringify({ ok: false, error: err?.message || 'Local API handler error' }));
        }
      });
    }
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), localApiDevPlugin()],
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  server: {
    proxy: {
      '/api/gstin': {
        target: 'https://www.gstinapi.in',
        changeOrigin: true,
        rewrite: (path) => {
          const url = new URL(path, 'http://localhost');
          const gstin = url.searchParams.get('gstin');
          return `/v1/gstin/${gstin}`;
        },
        headers: {
          'x-api-key': 'gak_5fb6429f13c54e27b61584c5190bc25b'
        }
      }
    }
  }
})

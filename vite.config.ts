import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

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
          // Load latest .env / .env.local into Node process.env only (server-side)
          const env = loadEnv(server.config.mode, process.cwd(), '');
          for (const [k, v] of Object.entries(env)) {
            if (!process.env[k]) process.env[k] = v;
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

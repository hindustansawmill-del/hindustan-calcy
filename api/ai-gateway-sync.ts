function setCorsHeaders(res: any): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-token');
  res.setHeader('Cache-Control', 'no-store');
}

function getGatewayConfig(): { url: string; apiKey: string; configured: boolean } {
  const url = (process.env.AI_GATEWAY_SYNC_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.AI_GATEWAY_API_KEY || '').trim();
  return {
    url,
    apiKey,
    configured: Boolean(url && apiKey)
  };
}

/**
 * Server-side proxy for the optional "Sync to Hindustan AI" button in /admin.
 * Keeps AI_GATEWAY_SYNC_URL and AI_GATEWAY_API_KEY strictly server-side (never exposed to browser JS).
 */
export default async function handler(req: any, res: any) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const config = getGatewayConfig();

  if (req.method === 'GET') {
    return res.status(200).json({
      success: true,
      configured: config.configured
    });
  }

  if (req.method === 'POST') {
    if (!config.configured) {
      return res.status(503).json({
        success: false,
        configured: false,
        error: 'AI_GATEWAY_SYNC_URL and AI_GATEWAY_API_KEY are not configured on the server.'
      });
    }

    const syncEndpoint = `${config.url}/api/sync`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const upstream = await fetch(syncEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey
        },
        body: JSON.stringify({
          app: 'calcy',
          source: 'hindustan-calcy-admin',
          triggeredAt: new Date().toISOString()
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const text = await upstream.text().catch(() => '');
      if (!upstream.ok) {
        return res.status(502).json({
          success: false,
          upstreamStatus: upstream.status,
          error: `Gateway sync returned HTTP ${upstream.status}${text ? `: ${text.slice(0, 200)}` : ''}`
        });
      }

      return res.status(200).json({
        success: true,
        upstreamStatus: upstream.status,
        syncedAt: new Date().toISOString()
      });
    } catch (err: any) {
      clearTimeout(timeoutId);
      const isTimeout = err?.name === 'AbortError';
      return res.status(502).json({
        success: false,
        error: isTimeout
          ? 'Timed out reaching Hindustan AI gateway sync endpoint.'
          : err?.message || 'Failed to contact Hindustan AI gateway.'
      });
    }
  }

  return res.status(405).json({ success: false, error: 'Method not allowed' });
}

/**
 * GET /api/health
 * Required AccioJob contract: HTTP 200 with exact body {"status":"ok"}.
 */
export function getHealth(_req, res) {
  res.status(200).json({ status: 'ok' });
}

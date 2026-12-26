export function errorHandler(err, _req, res, _next) {
  const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
  const isProduction = process.env.NODE_ENV === 'production';

  if (statusCode >= 500) {
    console.error('[server error]', err?.message || err);
  }

  const message =
    isProduction && statusCode >= 500
      ? 'Internal server error'
      : err?.message || 'Unexpected error';

  res.status(statusCode).json({ error: message });
}

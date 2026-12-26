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

  const body = { error: message };
  if (Array.isArray(err?.details) && err.details.length > 0 && statusCode < 500) {
    body.details = err.details;
  }

  res.status(statusCode).json(body);
}

import type { FastifyInstance } from 'fastify';

/**
 * Centralised error handler.
 * Returns the correct HTTP status for client errors (4xx) instead of
 * masking everything as 500. Includes a requestId so logs can be correlated.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const err = error as Error & {
      statusCode?: number;
      code?: string;
      validation?: unknown;
    };

    const statusCode =
      typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error({ err }, 'request failed');
    } else {
      request.log.warn({ err }, 'client error');
    }

    const envelope: Record<string, unknown> = {
      error: statusCode < 500 ? (err.code || 'BAD_REQUEST') : 'INTERNAL_ERROR',
      message:
        statusCode < 500
          ? err.message || 'The request could not be parsed.'
          : 'The request could not be completed.',
      requestId: String(request.id),
    };

    if (err.validation) {
      envelope.issues = err.validation;
    }

    reply.code(statusCode).send(envelope);
  });
}
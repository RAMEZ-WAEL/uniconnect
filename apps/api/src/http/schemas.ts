import { z } from 'zod';

export const errorResponse = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      details: z.unknown().optional(),
      requestId: z.string(),
    }),
  })
  .describe('Error envelope used by every non-2xx response');

/** Standard error responses attached to route schemas so they appear in OpenAPI. */
export const errors = (...codes: (400 | 401 | 403 | 404 | 409 | 422 | 429)[]) =>
  Object.fromEntries(codes.map((c) => [c, errorResponse])) as Record<number, typeof errorResponse>;

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export const uuidParam = z.object({ id: z.uuid() });

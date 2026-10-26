import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

export type FaultMode = 'none' | 'flaky' | 'down' | 'slow';

export interface SimulatorState {
  revision: number;
  fault: { mode: FaultMode; remainingFailures: number; latencyMs: number };
  requestCount: number;
}

export function createState(revision = 1): SimulatorState {
  return { revision, fault: { mode: 'none', remainingFailures: 0, latencyMs: 0 }, requestCount: 0 };
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const controlBody = z.object({
  revision: z.number().int().min(1).optional(),
  advance: z.boolean().optional(),
  fault: z
    .object({
      mode: z.enum(['none', 'flaky', 'down', 'slow']),
      failures: z.number().int().min(0).max(1000).optional(),
      latencyMs: z.number().int().min(0).max(60000).optional(),
    })
    .optional(),
});

/**
 * Registers fault injection (applied to data endpoints) and the `/__control` endpoints used by
 * tests and the `npm run sim:*` CLI. Control requires the shared control token.
 */
export function registerControl(
  app: FastifyInstance,
  state: SimulatorState,
  opts: { controlToken: string; maxRevision: number },
) {
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.url.startsWith('/__control')) return;
    state.requestCount += 1;
    const { fault } = state;
    if (fault.mode === 'down') {
      return reply.code(503).send({ error: 'service_unavailable' });
    }
    if (fault.mode === 'slow' && fault.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, fault.latencyMs));
    }
    if (
      fault.mode === 'flaky' &&
      fault.remainingFailures > 0 &&
      !request.url.startsWith('/health')
    ) {
      fault.remainingFailures -= 1;
      if (fault.remainingFailures === 0) fault.mode = 'none';
      return reply.code(503).send({ error: 'temporarily_unavailable' });
    }
  });

  const guard = async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.headers['x-control-token'];
    if (typeof token !== 'string' || !safeEqual(token, opts.controlToken)) {
      return reply.code(401).send({ error: 'invalid_control_token' });
    }
  };

  app.get('/__control/state', { preHandler: guard }, async () => state);

  app.post('/__control/state', { preHandler: guard }, async (request, reply) => {
    const parsed = controlBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_body' });
    const body = parsed.data;
    if (body.revision !== undefined) state.revision = Math.min(body.revision, opts.maxRevision);
    if (body.advance) state.revision = Math.min(state.revision + 1, opts.maxRevision);
    if (body.fault) {
      state.fault = {
        mode: body.fault.mode,
        remainingFailures: body.fault.mode === 'flaky' ? (body.fault.failures ?? 2) : 0,
        latencyMs: body.fault.mode === 'slow' ? (body.fault.latencyMs ?? 3000) : 0,
      };
    }
    return state;
  });
}

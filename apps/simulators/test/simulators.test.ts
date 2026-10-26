import { afterEach, describe, expect, it } from 'vitest';
import { buildHrDataset, buildSisDataset, createHrServer, createSisServer } from '../src/index.js';

const opts = { apiKey: 'test-key', controlToken: 'test-control' };
const servers: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe('SIS simulator', () => {
  it('returns deterministic data across calls', () => {
    expect(buildSisDataset(1)).toEqual(buildSisDataset(1));
    expect(buildSisDataset(2).length).toBeGreaterThan(buildSisDataset(1).length);
  });

  it('requires the API key and paginates with page/per_page', async () => {
    const { app } = createSisServer(opts);
    servers.push(app);
    const denied = await app.inject({ url: '/api/students' });
    expect(denied.statusCode).toBe(401);
    const res = await app.inject({
      url: '/api/students?page=2&per_page=50',
      headers: { 'x-api-key': 'test-key' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.meta).toMatchObject({ page: 2, per_page: 50, total: 121, total_pages: 3 });
    expect(body.data).toHaveLength(50);
  });

  it('injects transient failures and recovers', async () => {
    const { app } = createSisServer(opts);
    servers.push(app);
    const ctl = await app.inject({
      method: 'POST',
      url: '/__control/state',
      headers: { 'x-control-token': 'test-control' },
      payload: { fault: { mode: 'flaky', failures: 2 } },
    });
    expect(ctl.statusCode).toBe(200);
    const headers = { 'x-api-key': 'test-key' };
    expect((await app.inject({ url: '/api/students', headers })).statusCode).toBe(503);
    expect((await app.inject({ url: '/api/students', headers })).statusCode).toBe(503);
    expect((await app.inject({ url: '/api/students', headers })).statusCode).toBe(200);
  });

  it('rejects control requests without the token', async () => {
    const { app } = createSisServer(opts);
    servers.push(app);
    const res = await app.inject({
      method: 'POST',
      url: '/__control/state',
      payload: { advance: true },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('HR simulator', () => {
  it('uses bearer auth and cursor pagination', async () => {
    const { app } = createHrServer(opts);
    servers.push(app);
    expect((await app.inject({ url: '/v2/employees' })).statusCode).toBe(401);
    const headers = { authorization: 'Bearer test-key' };
    const first = (await app.inject({ url: '/v2/employees?limit=20', headers })).json();
    expect(first.items).toHaveLength(20);
    expect(first.nextCursor).toBe('20');
    const last = (await app.inject({ url: '/v2/employees?limit=20&cursor=40', headers })).json();
    expect(last.items).toHaveLength(8);
    expect(last.nextCursor).toBeNull();
  });

  it('applies revisions through the control endpoint', async () => {
    const { app } = createHrServer(opts);
    servers.push(app);
    await app.inject({
      method: 'POST',
      url: '/__control/state',
      headers: { 'x-control-token': 'test-control' },
      payload: { advance: true },
    });
    const health = (await app.inject({ url: '/health' })).json();
    expect(health.revision).toBe(2);
    expect(buildHrDataset(2)).toHaveLength(51);
  });
});

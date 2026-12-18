import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Humanitzer, HumanitzerError } from './index.ts';

function mock(responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift()!;
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  return { f, calls };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('humanize sends bearer + body and parses rate limit', async () => {
  const { f, calls } = mock([json({ text: 'hi', words_in: 1, words_out: 1, history_id: 3 }, 200, { 'x-ratelimit-limit': '120', 'x-ratelimit-remaining': '119', 'x-ratelimit-reset': '1' })]);
  const hz = new Humanitzer({ apiKey: 'hz_live_x', baseUrl: 'http://h/', fetch: f });
  const r = await hz.humanize('some text', { mode: 'casual' });
  assert.equal(r.history_id, 3);
  assert.equal(calls[0]!.url, 'http://h/v1/humanize');
  assert.equal((calls[0]!.init.headers as Record<string, string>).authorization, 'Bearer hz_live_x');
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string), { text: 'some text', mode: 'casual' });
  assert.deepEqual(hz.lastRateLimit, { limit: 120, remaining: 119, reset: 1 });
});

test('history builds query string', async () => {
  const { f, calls } = mock([json({ items: [], next_cursor: null })]);
  await new Humanitzer({ apiKey: 'k', baseUrl: 'http://h', fetch: f }).history({ kind: 'detect', limit: 5 });
  assert.equal(calls[0]!.url, 'http://h/v1/history?kind=detect&limit=5');
});

test('retries 5xx and network errors then succeeds', async () => {
  const { f, calls } = mock([json({ error: { code: 'internal_error', message: 'x' } }, 500), new TypeError('fetch failed'), json({ ok: 1 })]);
  const r = await new Humanitzer({ apiKey: 'k', fetch: f, maxRetries: 2 }).me();
  assert.deepEqual(r, { ok: 1 });
  assert.equal(calls.length, 3);
});

test('throws typed error without retrying 4xx', async () => {
  const { f, calls } = mock([json({ error: { code: 'invalid_request', message: 'too short' } }, 400)]);
  await assert.rejects(new Humanitzer({ apiKey: 'k', fetch: f }).detect('x'), (e: unknown) => {
    assert.ok(e instanceof HumanitzerError);
    assert.equal(e.code, 'invalid_request');
    assert.equal(e.status, 400);
    return true;
  });
  assert.equal(calls.length, 1);
});

test('gives up after maxRetries on 429', async () => {
  const { f, calls } = mock([json({ error: { code: 'rate_limited', message: 'slow' } }, 429), json({ error: { code: 'rate_limited', message: 'slow' } }, 429)]);
  await assert.rejects(new Humanitzer({ apiKey: 'k', fetch: f, maxRetries: 1 }).me(), { code: 'rate_limited', status: 429 });
  assert.equal(calls.length, 2);
});

test('reuses one idempotency key across retries', async () => {
  const { f, calls } = mock([json({ error: { code: 'idempotency_in_progress', message: 'busy' } }, 409), json({ text: 'ok', words_in: 1, words_out: 1, history_id: null })]);
  await new Humanitzer({ apiKey: 'k', fetch: f, maxRetries: 2 }).humanize('hi');
  const keys = calls.map((c) => (c.init.headers as Record<string, string>)['idempotency-key']);
  assert.equal(keys.length, 2);
  assert.ok(keys[0]);
  assert.equal(keys[0], keys[1]);
});

test('plan_required exposes upgrade_url', async () => {
  const { f } = mock([json({ error: { code: 'plan_required', message: 'Paid plan required', upgrade_url: 'https://humanitzer.com/pricing' } }, 402)]);
  await assert.rejects(new Humanitzer({ apiKey: 'k', fetch: f }).detect('x', { idempotencyKey: 'abc' }), (e: HumanitzerError) =>
    e.code === 'plan_required' && e.status === 402 && e.details?.upgrade_url === 'https://humanitzer.com/pricing');
});

export type Mode = 'standard' | 'academic' | 'casual';
export type Kind = 'humanize' | 'detect';
export type Verdict = 'human' | 'ai';

export interface HumanizeResult { text: string; words_in: number; words_out: number; history_id: number | null }
export interface DetectResult {
  ai_probability_percent: number;
  human_probability_percent: number;
  verdict: Verdict;
  word_count: number;
  sentences: { text: string; ai_score: number; verdict: Verdict }[];
  history_id: number | null;
}
export interface HistoryItem {
  id: number;
  kind: Kind;
  input: string;
  output: string | null;
  result: { ai_probability_percent: number; human_probability_percent: number; verdict: Verdict } | null;
  words: number;
  source: 'web' | 'api' | 'mcp';
  created_at: string;
}
export interface HistoryPage { items: HistoryItem[]; next_cursor: number | null }
export interface Me {
  user: { id: string; email: string | null; name: string | null; display_name: string | null; default_mode: Mode; keep_history: boolean };
  key: { id: string; name: string; prefix: string; scopes: string[] };
  usage: { requests_24h: number; words_24h: number; requests_30d: number; words_30d: number };
  rate_limit: { per_hour: number };
}
export interface RateLimit { limit: number; remaining: number; reset: number }

export type ErrorCode =
  | 'unauthorized' | 'forbidden' | 'invalid_request' | 'not_found' | 'rate_limited'
  | 'upstream_error' | 'unavailable' | 'internal_error' | 'network_error'
  | 'plan_required' | 'quota_exceeded' | 'idempotency_mismatch' | 'idempotency_in_progress';

/** Extra fields on plan_required / quota_exceeded errors. */
export interface ErrorDetails { upgrade_url?: string; resets_at?: string; plan?: string; needed?: number; remaining?: number }

export class HumanitzerError extends Error {
  constructor(message: string, readonly code: ErrorCode | string, readonly status: number, readonly rateLimit?: RateLimit, readonly details?: ErrorDetails) {
    super(message);
    this.name = 'HumanitzerError';
  }
}

export interface Options {
  apiKey: string;
  /** Default https://humanitzer.com. Point it at your own proxy when calling from a browser (the API sends no CORS headers). */
  baseUrl?: string;
  /** Retries on 429, 5xx and network errors. Default 2. */
  maxRetries?: number;
  fetch?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Humanitzer {
  private readonly base: string;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  /** Rate-limit headers from the most recent response. */
  lastRateLimit?: RateLimit;

  constructor(private readonly opts: Options) {
    if (!opts?.apiKey) throw new HumanitzerError('apiKey is required', 'unauthorized', 0);
    this.base = (opts.baseUrl ?? 'https://humanitzer.com').replace(/\/+$/, '') + '/v1';
    this.maxRetries = opts.maxRetries ?? 2;
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** `idempotencyKey` defaults to a fresh UUID per call, reused across retries so a retry is never charged twice. */
  humanize(text: string, opts: { mode?: Mode; idempotencyKey?: string } = {}): Promise<HumanizeResult> {
    const { idempotencyKey, ...rest } = opts;
    return this.request('POST', '/humanize', { text, ...rest }, idempotencyKey);
  }
  detect(text: string, opts: { idempotencyKey?: string } = {}): Promise<DetectResult> {
    return this.request('POST', '/detect', { text }, opts.idempotencyKey);
  }
  history(q: { kind?: Kind; limit?: number; cursor?: number } = {}): Promise<HistoryPage> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined) qs.set(k, String(v));
    const s = qs.toString();
    return this.request('GET', '/history' + (s ? `?${s}` : ''));
  }
  me(): Promise<Me> {
    return this.request('GET', '/me');
  }

  private async request<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const idem = method === 'POST' ? idempotencyKey ?? globalThis.crypto.randomUUID() : undefined;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(this.base + path, {
          method,
          headers: { authorization: `Bearer ${this.opts.apiKey}`, ...(body ? { 'content-type': 'application/json' } : {}), ...(idem ? { 'idempotency-key': idem } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      } catch (err) {
        if (attempt < this.maxRetries) { await sleep(backoff(attempt)); continue; }
        throw new HumanitzerError(err instanceof Error ? err.message : 'Network error', 'network_error', 0);
      }
      const rl = readRateLimit(res.headers);
      if (rl) this.lastRateLimit = rl;
      if (res.ok) return (await res.json()) as T;
      // 409: the same key is still in flight; retrying replays its stored result
      const retryable = res.status === 429 || res.status === 409 || res.status >= 500;
      if (retryable && attempt < this.maxRetries) {
        // honour the window reset for 429s, but never wait more than 30s
        const wait = res.status === 429 && rl ? Math.min(Math.max(rl.reset * 1000 - Date.now(), 0), 30_000) || backoff(attempt) : backoff(attempt);
        await sleep(wait);
        continue;
      }
      const j = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } & ErrorDetails } | null;
      const { code, message, ...details } = j?.error ?? {};
      throw new HumanitzerError(message ?? `HTTP ${res.status}`, code ?? 'internal_error', res.status, rl, Object.keys(details).length ? details : undefined);
    }
  }
}

function backoff(attempt: number): number {
  return 500 * 2 ** attempt + Math.floor(Math.random() * 250);
}

function readRateLimit(h: Headers): RateLimit | undefined {
  const limit = h.get('x-ratelimit-limit');
  if (limit === null) return undefined;
  return { limit: Number(limit), remaining: Number(h.get('x-ratelimit-remaining')), reset: Number(h.get('x-ratelimit-reset')) };
}

export default Humanitzer;

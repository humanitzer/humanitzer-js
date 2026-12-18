# @humanitzer/sdk

[![npm](https://img.shields.io/npm/v/@humanitzer/sdk.svg)](https://www.npmjs.com/package/@humanitzer/sdk) [![CI](https://github.com/humanitzer/humanitzer-js/actions/workflows/ci.yml/badge.svg)](https://github.com/humanitzer/humanitzer-js/actions/workflows/ci.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Typed, zero-dependency JavaScript/TypeScript client for the [Humanitzer](https://humanitzer.com) API: humanize AI text and detect AI writing. Node 18+, ESM and CommonJS.

## Install

```sh
npm install @humanitzer/sdk
```

Get an API key at https://humanitzer.com/app/developers.

## Quickstart

```js
import { Humanitzer, HumanitzerError } from '@humanitzer/sdk';

const hz = new Humanitzer({ apiKey: process.env.HUMANITZER_API_KEY });

const { text } = await hz.humanize(draft, { mode: 'academic' }); // at least 30 words
const r = await hz.detect(text);                                  // at least 80 words
console.log(r.verdict, r.ai_probability_percent, r.sentences);
```

CommonJS: `const { Humanitzer } = require('@humanitzer/sdk');`

## API

| Method | Endpoint | Returns |
| --- | --- | --- |
| `humanize(text, { mode? })` | `POST /v1/humanize` | `{ text, words_in, words_out, history_id }`. `mode`: `standard` (default), `academic`, `casual` |
| `detect(text)` | `POST /v1/detect` | `{ ai_probability_percent, human_probability_percent, verdict, word_count, sentences, history_id }` |
| `history({ kind?, limit?, cursor? })` | `GET /v1/history` | `{ items, next_cursor }` |
| `me()` | `GET /v1/me` | account, key, usage and rate limit |
| `lastRateLimit` | | `{ limit, remaining, reset }` from the last response |

Constructor options: `apiKey` (required), `baseUrl` (default `https://humanitzer.com`), `maxRetries` (default 2; retries 429, 409, 5xx and network errors with backoff), `fetch` (custom implementation).

### Errors

Failures throw `HumanitzerError` with `code` (`unauthorized`, `forbidden`, `invalid_request`, `not_found`, `rate_limited`, `upstream_error`, `unavailable`, `internal_error`, `network_error`, `plan_required`, `quota_exceeded`, `idempotency_mismatch`, `idempotency_in_progress`), `status`, `rateLimit` and `details` (`upgrade_url`, `resets_at`, …).

The API and MCP need a Pro or Max plan: a free key gets `plan_required` (402). Going over the monthly words, plus any credits, gives `quota_exceeded` (402) with `resets_at`.

### Idempotency

Every `humanize` and `detect` call sends an `Idempotency-Key` (a fresh UUID unless you pass `idempotencyKey`), kept the same across retries, so a retried request returns the first result and is never charged twice.

```js
try {
  await hz.detect(text);
} catch (err) {
  if (err instanceof HumanitzerError && err.code === 'rate_limited') console.log('retry after', err.rateLimit?.reset);
  else throw err;
}
```

### Browsers

The API sends no CORS headers. Call it from your server, or point `baseUrl` at your own proxy. Never ship an API key to the browser.

## Use it from Claude

Claude Code, remote server (no install):

```sh
claude mcp add --transport http humanitzer https://humanitzer.com/mcp --header "Authorization: Bearer hz_live_..."
```

Claude Desktop (`claude_desktop_config.json`), local stdio server via [@humanitzer/mcp](https://github.com/humanitzer/mcp):

```json
{
  "mcpServers": {
    "humanitzer": {
      "command": "npx",
      "args": ["-y", "@humanitzer/mcp"],
      "env": { "HUMANITZER_API_KEY": "hz_live_..." }
    }
  }
}
```

## Development

```sh
npm install && npm test && npm run build
```

Releases: push a `v*` tag; CI publishes to npm with provenance and creates a GitHub release.

## Links

- Website: https://humanitzer.com
- API docs: https://humanitzer.com/docs/api · OpenAPI spec: https://github.com/humanitzer/openapi
- SDK: https://github.com/humanitzer/humanitzer-js · CLI: https://github.com/humanitzer/cli · MCP: https://github.com/humanitzer/mcp

## License

MIT © Humanitzer

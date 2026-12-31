# Architecture and API

## Responsibilities

Web and desktop are clients. LM Studio owns downloading, loading, and inference. The gateway adds authentication, validation, and scheduling around an OpenAI-compatible upstream API.

The desktop uses Qt widgets, custom spatial visuals, and SQLite. Its profiles are organizational containers, not independently authenticated accounts. The browser holds conversations and keys in memory, stores the language preference and persona gallery in `localStorage`, and renders model output through a small Markdown subset built from DOM text nodes (no HTML injection).

`panel.py` manages keys locally. `manage.py` supervises the API and optional tunnel process, reports status, and supports Windows-login startup. Administration is not exposed through public HTTP routes.

## Routes

All listed `/v1` routes require `Authorization: Bearer <individual-key>`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Public minimal liveness; not full inference health |
| GET | `/v1/models` | Permitted chat models; known embedding names filtered |
| GET | `/v1/aurora/info` | Job protocol discovery, cancellation support, output-token limit |
| POST | `/v1/aurora/jobs` | Submit and receive job ID |
| GET | `/v1/aurora/jobs/{id}` | Poll caller-owned job |
| DELETE | `/v1/aurora/jobs/{id}` | Cancel caller-owned job and stop upstream generation |
| POST | `/v1/chat/completions` | Non-streaming compatible chat response |

Historical Aurora route names remain for compatibility. Example request body:

```json
{
  "model": "your-loaded-chat-model",
  "messages": [{"role": "user", "content": "Explain red supergiant stars."}],
  "temperature": 0.7,
  "max_tokens": 256,
  "stream": false
}
```

Jobs move through `queued`, `running`, and `done` or `error`. The web client polls about every two seconds. This avoids a single long HTTPS request; it does not speed up inference. Stopping in the browser sends `DELETE` for the job: the gateway cancels the task, which closes the upstream request so LM Studio stops generating, and frees the caller's queue slot. Against a gateway without that route the client only stops waiting and says so.

## Boundaries

Defaults: one concurrent inference, up to eight pending jobs, one pending job per key, and 30 submissions/model-list requests per minute per key. Validation limits body size, message count, aggregate context, temperature, and requested output tokens (up to 8192, because reasoning models spend part of the budget thinking). A model can impose lower limits.

Completed jobs expire after roughly ten minutes, with periodic cleanup and a count limit. Jobs and rate counters are in-memory. Run one gateway worker: queues are not coordinated across processes or machines.

| Data | Location |
| --- | --- |
| Browser chat and key | Tab memory |
| Browser persona gallery and language preference | `localStorage` of the site origin |
| Desktop profiles, history, lists | Local SQLite in `%LOCALAPPDATA%\AuroraAI` |
| Key verifiers and administrative labels | Private SQLite in `%LOCALAPPDATA%\AuroraServer` |
| Jobs and responses | Temporary gateway memory |
| Model files | LM Studio |

The tunnel forwards HTTPS to the loopback gateway, which calls local LM Studio. CORS supplements authentication, never replaces it. Explicit `web_origins` replaces the built-in allowlist. Static hosting and inference are independently deployed.

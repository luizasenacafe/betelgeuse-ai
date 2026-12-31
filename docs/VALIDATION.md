# Validation record

## 0.6.0 Preview

- English and Brazilian Portuguese were tested in the web app at desktop and mobile viewport sizes. A simulated model response was used to check preservation of chat, model selection and drafts. The server panel was tested with mocked supervisor and key data.
- Desktop tests cover language changes with multiple profiles, an unsaved draft, model selection, temporary credentials, notes and user instructions. These tests use local fixtures without real model inference.
- Windows x64 installer, unsigned, SHA-256 `551872f190bb5ae837ec530fb1ca49436f885c937e222a96ae16d68ff98c29ed`

## Pages migration and web 0.5: December 12, 2026

Executed on Windows with Python 3.13:

- **9 gateway tests passed**, adding job cancellation (ownership, prompt return, freed queue slot), the reasoning-budget error, the 8192-token limit, and the GitHub Pages origin with `DELETE` preflight.
- **4 desktop tests passed**, unchanged.
- **Live gateway check:** a gateway started from this repository with a temporary key database talked to a real LM Studio model. Unauthenticated requests returned 401, two issued keys could not read each other's jobs, a real answer came back through the job queue, and a revoked key returned 401. With a 60-token limit the reasoning model returned an empty answer, which led to the clearer error and the higher limit.
- **Browser check** against a simulated OpenAI-compatible endpoint: connect, persona selection and creation, persistence across reload, duplicate/delete, hostile import data rendered as text, regenerate, edit, per-conversation tuning, stop, and Markdown rendering without HTML injection.

Not covered: remote mode from the published Pages origin against a live tunnel, and local mode against LM Studio with CORS enabled.

## Repository refresh: November 11, 2026

Executed on Windows with Python 3.13:

- **4 desktop tests passed:** profile/history separation, URL and transport handling, a simulated GUI conversation and organizer flow, and draft preservation after connection failure.
- **7 gateway tests passed:** authentication/revocation, model validation/rate limits, request limits, job ownership, queue capacity, compatible response contract/upstream failure, and browser-origin restrictions with authentication preserved.
- JavaScript syntax checks passed for `web/app.js` and `web/download.js` (the latter was removed in December 2026).

The test suites use simulated upstream responses and temporary databases. They do not require or certify a live LM Studio model. The server test run emits an upstream Starlette warning about future HTTPX test-client compatibility; the tests currently pass.

GitHub Actions runs the Python suites on Windows and JavaScript syntax checks on Linux. A green workflow establishes these checks only; it does not establish production uptime or a security audit.

## Previous integration work: September 2026

- A browser client received a real response from the self-hosted gateway and LM Studio using a temporary key. That test does not establish current server availability.
- Browser smoke checks exercised simulated authenticated chat, model selection, safe text rendering, new conversations, tutorials, mobile layout, and installer reconstruction.
- The installer was smoke-installed in an isolated directory and the installed executable hash matched its source binary. A fresh launch on another Windows PC was not established by that check.

## Packaged desktop snapshot

The preserved installer is version **0.4.0**, built during the September delivery. It is unsigned and contains no model weights. The November repository refresh republishes that existing artifact; it is not a new binary build. The raw desktop executable is distributed as a release asset rather than a newly tracked source file.

Installer size: **51,872,499 bytes**.

SHA-256 of `Betelgeuse-Setup.exe`:

```text
9ac5354f63f1c4ac6cb176fdca3afa3e02656d4e805e9da9ad8ac8b435f8f6e5
```

The website links this installer from GitHub Releases and shows the hash above. Build scripts are included; exact binary reproducibility is not asserted.

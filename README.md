# Betelgeuse A.I.

**Your models. Your infrastructure. Your universe.**

A privacy-focused AI chat application with a cinematic web interface, a native Windows client, and a self-hosted Python gateway for LM Studio. Choose where inference happens: on your own computer or on a server you trust.

[![Checks](https://github.com/luizasenacafe/betelgeuse-ai/actions/workflows/checks.yml/badge.svg)](https://github.com/luizasenacafe/betelgeuse-ai/actions/workflows/checks.yml)
![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![Status](https://img.shields.io/badge/status-working%20prototype-d76c48)

[Explore the web app](https://luizasenacafe.github.io/betelgeuse-ai/) · [User guide (English PDF)](https://luizasenacafe.github.io/betelgeuse-ai/downloads/Manual-Betelgeuse-EN.pdf) · [Manual (PT-BR PDF)](https://luizasenacafe.github.io/betelgeuse-ai/downloads/Manual-Betelgeuse.pdf) · [Windows downloads](https://github.com/luizasenacafe/betelgeuse-ai/releases) · [Getting started](docs/GETTING_STARTED.md) · [Architecture](docs/ARCHITECTURE.md)

![Betelgeuse web interface with a red supergiant background and translucent chat panels](docs/images/web.png)

## What it does

- **Choose your inference environment.** Connect to local LM Studio or an authenticated Betelgeuse server over HTTPS. Browser-to-local connections remain experimental.
- **Use the models you select.** Discover chat models and switch connections through the interface. Downloading and loading models happens in LM Studio; Betelgeuse does not bundle or train models.
- **Create your own AIs.** A persona gallery stores named AIs with an avatar, instructions, creativity, response length, and an optional preferred model. Export and import the gallery as JSON to share it. The desktop also supports separate profiles and local conversation history.
- **Steer every answer.** Regenerate a reply, edit an earlier message, tune temperature and length per conversation, and stop generation. Stopping cancels the job on the gateway and closes the upstream request.
- **Share a self-hosted server.** Issue and revoke individual keys through a local control panel. A bounded job queue accommodates slow inference without holding a single tunnel request open.
- **Control the experience.** A red supergiant rendered in real time behind the interface (with a static fallback), translucent panels, responsive layouts, reduced-motion controls, and connection tutorials support the web experience.

## Project at a glance

| Component | Implementation | Current status |
| --- | --- | --- |
| Web client | HTML, CSS, JavaScript, Canvas | Chat UI with persona gallery and answer controls; local and remote modes; hosted on GitHub Pages |
| Desktop | Python, PySide6, SQLite | Windows client with profiles and local history |
| Gateway | FastAPI, HTTPX, asyncio | Authentication, validation, queue limits, job polling and cancellation |
| Server control | Python / PySide6 | Local key management and Windows process supervision |
| HTTPS | Cloudflare Tunnel | Temporary development URLs, separate from the website |
| Distribution | PyInstaller + Inno Setup | Unsigned Windows x64 installer, version 0.6.0 Preview |
| Original prototype | React, TypeScript, Electron, Vite | Archived in `legacy/`; simulated chat |

## Languages

Choose **English** or **PT-BR** in the web header, the Windows sidebar or the server panel. The web app starts in the browser language and the desktop apps use the system locale. Portuguese locales use Brazilian Portuguese. Other locales default to English. Each interface remembers your choice separately.

The built-in assistants follow the selected language. Chats, notes and custom instructions stay as written. Model responses depend on the model and instructions.

Originally called Aurora A.I., the project retains compatibility names such as `aurora.py`, `/v1/aurora/jobs`, and `AURORA_*`.

## Quick start

From the repository root, with Python installed:

```sh
python -m http.server 8766 --bind 127.0.0.1 --directory web
```

Open `http://127.0.0.1:8766`. Choose a connection, enter its endpoint and required key, test, and select a chat model. Opening the interface alone does not start an AI model.

For Windows desktop, server setup, and installer builds, follow [Getting started](docs/GETTING_STARTED.md). The complete static website, both PDF manuals and their HTML sources, and original star artwork are included in `web/`. Pushing to `main` deploys `web/` to GitHub Pages.

## How it works

```mermaid
flowchart LR
    W[Web client] -->|Experimental local API| L[Local LM Studio]
    D[Windows desktop] -->|Local API| L
    W -->|HTTPS + key| T[Cloudflare Tunnel]
    D -->|HTTPS + key| T
    T --> G[Python gateway]
    G --> Q[Bounded job queue]
    Q --> S[Server-side LM Studio]
```

The website hosts the interface, not the model. Remote inference requires the server computer to remain awake, online, and running LM Studio. Changing the website domain does not change the tunnel address.

## Engineering highlights

- Per-key job ownership checks prevent one key from retrieving another key's response.
- Random bearer keys are stored as SHA-256 verifiers rather than plaintext.
- Explicit browser-origin allowlists, payload validation, model filtering, rate limits, and bounded concurrency protect the inference boundary.
- The browser keeps conversations and keys in tab memory, with no analytics. The persona gallery and language preference are saved in `localStorage`; imported personas are validated and rendered as text.
- The desktop stores profiles and history in local SQLite. Persona instructions are prompt context, not model fine-tuning.
- The website links the installer from GitHub Releases and publishes its SHA-256 hash; no binaries are tracked in Git.

See [Architecture](docs/ARCHITECTURE.md), [Privacy](docs/PRIVACY.md), and [Validation](docs/VALIDATION.md) for implementation details and boundaries.

## Repository map

```text
web/                         Current static web app and artwork
betelgeuse-python/source/     Desktop client, storage, build spec, tests
betelgeuse-python/server/     Gateway, control panel, supervisor, tests
packaging/                   Windows installer definition
examples/                    Non-secret configuration example
docs/                        English guides, architecture, screenshots
legacy/electron-prototype/   Original Aurora React/Electron prototype
.github/workflows/           Automated checks and the GitHub Pages deployment
```

## Run checks

```sh
python -m pip install -r betelgeuse-python/server/requirements.txt -r betelgeuse-python/source/requirements.txt
python -m unittest discover -s betelgeuse-python/source -p "test_*.py" -v
python -m unittest discover -s betelgeuse-python/server -p "test_*.py" -v
node --check web/app.js
```

Backend tests use a simulated upstream model and temporary key databases. No private credentials or model download is required.

## Limitations and next steps

<details>
<summary>View the native Windows interface</summary>

![Native Betelgeuse desktop with a disposable example profile](docs/images/desktop.png)

</details>

This is a working prototype, not a managed production service. Responses appear when complete rather than streaming token by token. Temporary tunnel URLs can change. The Windows installer is unsigned. Local browser mode depends on permissions and CORS. Remote use requires trusting the server operator and transport providers.

Reasoning models spend part of the response budget thinking; raise the response length if an answer comes back empty or cut.

Potential next steps: a named tunnel with a stable address, signed Windows releases, streaming responses, optional saved conversations, and an English application UI. These are planned directions, not shipped features.

## About

Created by **L.**, inspired by Betelgeuse, the red supergiant star. Built to explore local inference, privacy-conscious product design, desktop development, and practical self-hosting.

The repository was renamed from `Aurora_AI` to `betelgeuse-ai`; GitHub redirects the old URL. See [CHANGELOG.md](CHANGELOG.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

Source code is provided under the [MIT License](LICENSE), consistent with the original repository's license declaration. Third-party libraries, tools, and model weights retain their own licenses. Artwork provenance is recorded in [ARTWORK.txt](docs/ARTWORK.txt).

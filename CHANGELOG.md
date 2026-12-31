# Changelog

## 0.6.0 Preview · English and Brazilian Portuguese

- Switch languages in the web app, Windows app and server panel. Each saves its own preference.
- Localize built-in assistants while retaining conversation history, custom instructions and drafts.
- Add English and Brazilian Portuguese user guides, English screenshots and a bilingual Windows installer.

## Live star — 2026-12-12

- Replaced the static background with a real-time red supergiant (`web/star.js`, WebGL): convective cells, glowing fissures, limb darkening, corona, pulsation, and pointer parallax. It dims behind conversations and brightens while the model generates.
- The original artwork remains as the fallback when WebGL is unavailable; the motion toggle and reduced-motion preference freeze the star.
- Refined the glass panels and welcome typography.

## GitHub Pages and web 0.5 — 2026-12-12

- Moved the website to GitHub Pages (`web/` deployed by a workflow) and renamed the repository to `betelgeuse-ai`.
- Added the persona gallery (**Minhas IAs**): named AIs with avatar, instructions, creativity, response length and preferred model, saved in the browser, with JSON export/import.
- Added answer controls: regenerate, edit a previous message, per-conversation tuning, and a real stop.
- Gateway: `DELETE /v1/aurora/jobs/{id}` cancels a job and the upstream request; output limit raised to 8192 tokens; clearer error when a reasoning model exhausts its budget; GitHub Pages origin allowed by default.
- Rendered answers with a safe Markdown subset.
- Added a Portuguese user manual as a downloadable PDF.
- Replaced the split in-repo installer with a direct GitHub Releases link.

## Repository refresh — 2026-11-11

- Added current web client, animated red-star artwork, desktop-download assets, and installer definition.
- Synchronized Python sources, including the web-origin permission fix.
- Added English onboarding, architecture, privacy, contribution, and validation documents.
- Preserved the React/Electron prototype under `legacy/electron-prototype/`.
- Added automated Python tests and JavaScript checks.
- Archived the existing desktop 0.4.0 installer as a prerelease artifact; this refresh does not claim a new desktop build.

## Web and desktop delivery — September 2026

- Rebranded Aurora A.I. to Betelgeuse A.I.
- Built PySide6 desktop profiles, local history, spatial visuals, and configurable model connections.
- Added FastAPI gateway, job polling, key management, and Windows tunnel supervision.
- Delivered static web chat with remote and experimental local modes, tutorials, and tab-only history.
- Added a red-supergiant background, animation, translucent panels, and motion controls.
- Built an unsigned per-user Windows 0.4.0 installer with shortcuts and uninstall support.

## Original prototype

React / TypeScript / Electron interface under the Aurora name, with simulated chat behavior.

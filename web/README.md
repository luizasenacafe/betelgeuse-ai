# Betelgeuse web client

This directory is the complete static website, deployed to GitHub Pages, including artwork and both PDF manuals. There is no npm build step. Serve it over HTTP with the command in the root README; do not open `index.html` as a local file.

`app.js` handles local/remote connections, the persona gallery, answer controls, and tab-only conversations. `star.js` renders the animated red supergiant behind the interface with a WebGL fragment shader and falls back to the static artwork. `style.css` contains base layout, `stellar.css` adds the red-star background and translucent surfaces, and `features.css` styles the gallery, message controls, and manual links. `manual.html` is the source of `downloads/Manual-Betelgeuse.pdf`. `desktop.html` links the installer in GitHub Releases.

English is the source language. Load `languages.js` before `app.js` so that text bindings only cover static elements. The Brazilian Portuguese catalog also localizes controls, built-in assistants and known gateway errors. `manual-en.html` is the source for `downloads/Manual-Betelgeuse-EN.pdf`. English project documentation is in `../docs/`. Credentials are entered at runtime, never bundled. The website's origin must be allowed by the remote gateway. Hosting-account configuration is intentionally excluded from this public snapshot.

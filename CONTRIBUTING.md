# Contributing to Fretline Drift

Thanks for helping improve Fretline Drift. Bug reports, fixes, and small gameplay ideas are welcome.

## Local setup

You need Node.js 20 or newer and npm.

```bash
git clone https://github.com/davidsandyofficial/fretline-drift.git
cd fretline-drift
npm install
npm run dev
```

The dev server prints a local URL. Open it in a browser. Audio starts after you tap or click to launch a run.

## Checks before you open a pull request

```bash
npx tsc --noEmit
npm run build
npm run preview
```

`npm run build` writes the static site to `dist/`, including `public/.htaccess`, the PWA manifest, the service worker, and the icons. Please keep `public/.htaccess` in the repo so deploys keep the correct MIME types and embed headers.

## Issues

- Search existing issues before opening a new one.
- For bugs, use the bug report template and include your device, OS, browser, steps to reproduce, and what you expected versus what happened.
- For ideas, use the feature request template and say how the change helps players.

## Pull requests

- Keep each pull request focused on one change.
- Describe what changed and how you tested it (desktop and mobile if the change affects controls or layout).
- Do not commit `node_modules/`, `dist/`, or `.env` files.
- Match the existing code style. Game UI styles stay scoped under `.sml-game-*` so the WordPress embed does not clash with the site theme.

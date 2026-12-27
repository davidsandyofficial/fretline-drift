# Changelog

All notable changes to Fretline Drift are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- GitHub Actions workflow to build and deploy `dist/` to WPX (`public_html/fretline-drift/`) on pushes to `main`. Prepared locally; not live until the WPX FTP secrets are configured and the workflow is pushed.

## [1.0.0] - 2026-12-27

### Added

- 3D six-string harmonic highway rendered with Three.js, with Rapier physics for bouncing shards.
- Live Web Audio synthesis for pads, percussion, guitar-like plucks, and chord strums. No external audio files.
- Key, Mode, Tempo, and Graphics Quality selectors before a run.
- Mobile touch and swipe controls, plus desktop keyboard controls (arrow keys, A/D, 1–6, Space, P/Esc, M).
- Installable PWA with a web app manifest and a service worker that caches the app shell for offline fallback.
- WordPress embed mode via `?embed=1`, which hides the standalone chrome and shows a compact attribution line.
- Public launch on [sandymusiclab.com/fretline-drift](https://sandymusiclab.com/fretline-drift/) and the [tools page](https://sandymusiclab.com/tools/fretline-drift/).

[Unreleased]: https://github.com/davidsandyofficial/fretline-drift/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/davidsandyofficial/fretline-drift/releases/tag/v1.0.0

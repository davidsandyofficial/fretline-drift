# Changelog

All notable changes to Fretline Drift are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0] - 2026-12-27

### Added

- Mode biome palettes in `src/game/BiomePalettes.ts`: Major is a golden-hour amber canyon, Minor is deep aurora indigo, and Dorian is misty jade and copper. Overdrive uses its own palette, and the scene lerps toward the active palette.
- Sectioned charts in `src/game/ChartGenerator.ts`. A run moves through INTRO, VERSE, CHORUS, BRIDGE, and FINALE, and the chart can spawn sustain notes. Obstacles are kept off the same lane as a sustain.
- Daily Challenge toggle. When it is on, the chart is seeded from the UTC date so everyone gets the same chart that day.
- Timing feedback for PERFECT, GREAT, and GOOD, with EARLY or LATE drift. An active chord strum shows ACTIVE!, and passing an obstacle in an adjacent lane shows CLOSE! and awards a close-call bonus.
- Personal bests stored in `localStorage` per mode, tempo, and daily or free run. The scorecard shows the best score and a NEW BEST badge.
- Challenge links. Query parameters `key`, `mode`, `bpm`, `daily`, and `target` preload a challenge, and the scorecard share text plus the Copy Challenge button include a link that sets the player's score as the target.
- HUD additions: a song-section pill, a timing popup, milestone banners, and a target-score pill.
- Haptic vibration through `navigator.vibrate` on devices that support it.
- A horizon landmark with dual counter-rotating halo rings, and phrase arches when the song section changes.
- Foreground bokeh motes.
- A WebGL context-loss overlay that says graphics are paused while the GPU recovers.
- Open Graph and Twitter card meta tags in `index.html`.
- Audio additions: a procedural stereo reverb bus, stereo string panning, a pick transient with body resonance, section-aware groove changes, and cues for section risers, close dodges, combo milestones, fret buzz, and sustain shimmer.
- GitHub Actions workflow to build and deploy `dist/` to WPX (`public_html/fretline-drift/`) over SFTP on pushes to `main`, after a read-only check that the remote folder is the game directory. This landed after v1.0.0.

### Changed

- The menu and end screens put visual quality, Daily Challenge, and reduced motion inside an Options disclosure. The menu start button reads Play.
- Default visual quality is Balanced on mobile user agents and Ultra otherwise.
- Letter grades changed. S+ now needs accuracy of at least 95%, a perfect-hit ratio of at least 0.45, and a score of at least 14,000. The S, A, and B accuracy cutoffs moved from 90, 80, and 65 to 88, 78, and 62.
- Post-processing now uses quarter-resolution selective bloom, ACES filmic tone mapping, and dynamic resolution scaling between 0.65 and 1.0. The earlier screen-space AO and reflection approximation is no longer in the pipeline.
- The highway deck texture adds wood grain, brushed-nickel fret wires, and pearloid inlays. Canyon pillar caps and shadow lights follow the biome colors.
- Sky, canyon, highway, lake, cloud, and post-process shaders were updated for the biome palettes.

## [1.0.0] - 2026-12-27

### Added

- 3D six-string harmonic highway rendered with Three.js, with Rapier physics for bouncing shards.
- Live Web Audio synthesis for pads, percussion, guitar-like plucks, and chord strums. No external audio files.
- Key, Mode, Tempo, and Graphics Quality selectors before a run.
- Mobile touch and swipe controls, plus desktop keyboard controls (arrow keys, A/D, 1–6, Space, P/Esc, M).
- Installable PWA with a web app manifest and a service worker that caches the app shell for offline fallback.
- WordPress embed mode via `?embed=1`, which hides the standalone chrome and shows a compact attribution line.
- Public launch on [sandymusiclab.com/fretline-drift](https://sandymusiclab.com/fretline-drift/) and the [tools page](https://sandymusiclab.com/tools/fretline-drift/).

[Unreleased]: https://github.com/davidsandyofficial/fretline-drift/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/davidsandyofficial/fretline-drift/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/davidsandyofficial/fretline-drift/releases/tag/v1.0.0

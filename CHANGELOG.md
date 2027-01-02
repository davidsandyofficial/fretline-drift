# Changelog

## [2.1.0] - 2027-01-01

### Changed
- **Game-feel polish:** spring-damper pick movement and elastic squash-and-stretch on hits; a short bloom and vignette lift on Perfect hits and chord strums, limited to fewer than 3 flashes per second.
- **Reduced motion:** camera shake and beat bob now respect Reduced Motion; the Reduced Motion toggle is also in the Pause menu and is remembered.
- **Performance:** faster adaptive resolution scaling with an automatic direct-render fallback on slow devices, and a lower pixel-ratio cap on touch devices.
- **Spatial audio:** stereo panning now spans the lanes symmetrically in 4-lane mode as well as 6-string mode.
- **Delivery:** the Real Guitar (Mic) engine loads only when Mic mode is used. Mic mode stays on-device; no audio leaves the browser.

### Added
- Automated headless playtest: npm run playtest.

## [2.0.0] - 2026-12-27

### Added
- **Optional Real Guitar Mode (On-Device Mic Pitch Detection):** Play with a real acoustic or electric guitar via `public/pitch-worklet.js` (`AudioWorkletProcessor` running McLeod Pitch Method / NSDF + RMS onset detection strictly on-device, with automatic `AnalyserNode` fallback). Detects all 6 open strings (E2 82.41 Hz, A2 110.00 Hz, D3 146.83 Hz, G3 196.00 Hz, B3 246.94 Hz, E4 329.63 Hz) with octave/harmonic sanity checks, auto-switches to 6-string view, includes a live Mic Check & saved Mic Latency Offset slider (`-150 ms` to `+150 ms`), and falls back gracefully to Slide mode if mic permission is denied or unavailable.
- **Non-Intrusive End-of-Run Sandy Music Lab Funnel:** Single small, dismissible contextual recommendation card inside the Scorecard (Free Online Guitar Tuner for lower accuracy or Real Guitar runs; Free 43-Chord Chart Pack, Campfire Songbook, or Beginner Acoustic Guitar & Songwriting Kit for solid runs) with GA4 `offer_impression`, `offer_click`, and `offer_dismiss` tracking.

### Changed
- Kept **Slide / Glide** as the default control mode while adding **Real Guitar (Mic)** alongside **Tap Lanes** and **Classic Strum**.
- Updated `public/_headers` `Permissions-Policy` to allow `microphone=(self)` and bumped Service Worker cache to `fretline-drift-v2.0.0`.

## [1.3.1] - 2026-12-27

### Changed
- **Slide / Glide Default Control Mode:** Made smooth Slide / Glide the default control mode on both mobile and desktop (drag across the highway or bottom Slide Rail on touch/mouse, use `←/→`, `A/D`, or `1-6` on keyboard, and press `Space` for Overdrive). Staying aligned on glowing ribbon rails holds long notes for ticking `+15` bonus points; sliding off early breaks the hold cleanly. Tap Lanes and Classic Strum remain available in Options.
- **Interactive Song-Synced Audio Mix:** Routed real-song playback through a live Web Audio `BiquadFilterNode` (20 kHz wide-open clarity) + `GainNode` (1.0x) chain. Catching notes and riding hold rails keeps the song at 100% bright clarity and layers a song-key-matched pentatonic guitar pluck (*Floor* in C Minor, *Threadbare* in Ab Major, *You Are My Refuge* in D Major) with visible string vibration and mobile haptic feedback. Missing a note or sliding off a hold rail early briefly muffles the track (~950 Hz low-pass + 0.58x gain dip + muted-string thud) and snaps straight back to full clarity the instant you catch the next note.
- **Smooth One-Thumb Melodic Charts:** Refined all three song charts (`floor.json`, `threadbare.json`, `you-are-my-refuge.json`) to follow readable step-wise melodic paths (max 1-lane jump under 420ms) locked to the real song beats and holds.
- **Original Rhythm Highway Branding:** Removed all third-party trademark wording across the UI, code, and documentation.
- **PWA Cache Bump:** Bumped service worker cache to `fretline-drift-v1.3.1`.

## [1.3.0] - 2026-12-27

### Added
- **Real Song-Synced Note Charts (`public/charts/*.json`):** Analyzed *Floor* (126 BPM, 468 notes / 112 hold rails), *Threadbare* (101 BPM, 315 notes / 51 hold rails), and *You Are My Refuge* (75 BPM, 426 notes / 99 hold rails) via STFT spectral-flux onset, beat-grid alignment, sub-band spectral lane mapping, and RMS sustain detection.
- **Tap-on-the-Beat Controls & Mode Toggles:** 4-Lane default mode with big thumb-friendly touch tap zones (`A S D F` / `J K L ;`), 6-String Guitar Mode toggle (`1-6` / `E-A-D-G-B-e`), and optional Classic Strum Mode (`Arrows` + `Space`).
- **Interactive Song-Synced Audio Feedback:** Clean musical accent & harmonic pluck pop on hits; subtle muted-string thud + brief track volume ducking (~0.72x for ~160ms) on misses and wrong-lane taps.
- **Unmistakable Long Notes (Hold Rails) & Explicit Spacebar UX:** Glowing dual-layer 3D ribbon tails + end caps, pulsing `HOLD` / `HOLDING +15` badge, continuous spark beam & ticking bonus points while held, 3-line visual control legend on Start & Pause screens, and labeled `[SPACE] OVERDRIVE` / `[SPACE] STRUM` HUD button.
- **Phase 2 Graphics & Diegetic UI:** Fixed curved-world mismatch (unified flat plane across deck, strings, notes, hold ribbons, hit-bar, pick, canyon & lake), restored WebGL2 MSAA (`samples: 4` desktop / `2` mobile) on offscreen bloom render target, added per-biome PMREM environment reflections & biome-matched fog, Fresnel rim lighting on notes & pick, stronger plucked string vibration, stark high-contrast Minor biome palette, diegetic combo/Overdrive energy on fretboard & strings, and adaptive vertical stems + tension-and-release phrasing for Synth Jam.
- **Wordle-Style Spoiler-Free Share Card & Daily Streak:** 12–16 block emoji run-summary strip on the Scorecard and copied challenge links, plus persisted local Daily Streak counter with 1 automatic Streak Freeze.

### Changed
- Bumped service worker cache name to `fretline-drift-v1.3.0` (cleans older caches on activate).

All notable changes to Fretline Drift are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-12-27

### Added
- **3 Original Songs by David Sandy:** Added loudness-normalized (EBU R128 -14 LUFS, 128 kbps stereo) MP3 tracks in `public/audio/`: **Floor** (126 BPM, 3.64 MiB), **Threadbare** (101 BPM, 2.78 MiB), and **You Are My Refuge** (75 BPM, 4.35 MiB), plus **Synth Jam** procedural Web Audio mode.
- **Song Selector & Organic Spotify Links:** Added 4-track Song Selector on the menu and clean "Now Playing — Listen on Spotify" links in the HUD and end-of-run scorecard.
- **AudioContext Master Clock & Fixed-ms Hit Windows:** Replaced frame-driven beat timers with `AudioContext.currentTime` lookahead scheduling and fixed-millisecond hit windows (50 ms Perfect, 100 ms Great, 145 ms Good) so Overdrive and higher BPMs never shrink hit windows and hit-stop never drifts song time.
- **Timing Calibration:** Added persisted audio offset calibration (`-150 ms` to `+150 ms` slider plus interactive 4-beat Tap-to-Calibrate metronome) in Options and Pause menus.
- **Colorblind-Safe Mode & ADA Accessibility:** Added persisted Okabe-Ito colorblind-safe palette with distinct bass/treble note geometry and lane symbols, removed `user-scalable=no`, restored `:focus-visible` rings, raised HUD label floor to 12 px, and added an `aria-live="polite"` status announcer.
- **Canonical URL & GA4 Telemetry:** Added `<link rel="canonical" href="https://sandymusiclab.com/tools/fretline-drift/">` and same-origin GA4 event tracking (`level_start`, `level_end`, `post_score`, `share`, `replay_click`, `spotify_click`, `cta_click`).

### Changed
- **Removed 2 MB Rapier WASM (`@dimforge/rapier3d-compat`):** Replaced with a zero-GC pooled `THREE.InstancedMesh` kinematic shard system, cutting total JS/WASM bundle size by 75.25% (from 2,706,399 bytes to 669,878 bytes) for instant boot.
- **Daily Challenge & Challenge Share Links:** Switched Daily Challenge rollover to local calendar date with unsigned 32-bit FNV-1a + Mulberry32 seeding, included `mode`, `seed`, `date`, `song`, and `target` in every share URL, and pointed share links to `https://sandymusiclab.com/tools/fretline-drift/`.
- **Service Worker & Cache Headers:** Versioned `public/sw.js` cache to `fretline-drift-v1.2.0`, excluded `sw.js` from immutable caching in `.htaccess`, and avoided precaching large MP3s during SW install.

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

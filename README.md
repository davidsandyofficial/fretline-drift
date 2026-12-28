# Fretline Drift

**[▶ Play: https://sandymusiclab.com/fretline-drift/](https://sandymusiclab.com/fretline-drift/)**

[![License](https://img.shields.io/github/license/davidsandyofficial/fretline-drift)](LICENSE) [![Live demo](https://img.shields.io/badge/demo-play%20live-brightgreen)](https://sandymusiclab.com/fretline-drift/)

Part of [Sandy Music Lab](https://sandymusiclab.com/).

A free, open-source 3D harmonic highway music runner built for [Sandy Music Lab](https://sandymusiclab.com) (`sandymusiclab.com`) and open-sourced by [David Sandy on GitHub](https://github.com/davidsandyofficial).

Surf a luminous guitar-pick craft along a floating 6-string harmonic highway suspended over a twilight synth canyon—with **100% live procedural Web Audio synthesis**, **custom GLSL shaders**, **Rapier WASM physics**, and built-in **WordPress `?embed=1` iframe support**.

![Fretline Drift screenshot](docs/screenshot.jpg)

## Highlights

- **100% Procedural Audio (Web Audio API)** — zero external MP3s, zero licensing headaches. Live ambient indie/worship pads, punchy kick/hat pulse with ±8% percussive pitch humanization, plucked guitar-like arpeggios, and lush chord swells.
- **Selectable Musicality** — choose Key (`C`, `D`, `E`, `F`, `G`, `A`), Mode (`Major`, `Minor`, `Dorian`), and Tempo (`96`, `118`, `140 BPM`).
- **Custom GLSL Shaders** — twilight canyon sky dome with sliced sun disk & starfield, reactive topographic canyon ridges, and a glowing 6-string fret highway synced to the beat.
- **Rapier WASM Physics (`@dimforge/rapier3d-compat`)** — dynamic bouncing shards rendered via a single `THREE.InstancedMesh` (1 draw call for up to 64 active rigid bodies).
- **Game Feel & Accessibility** — `ACESFilmicToneMapping`, shader pre-warming (`renderer.compile`), 130ms strum input buffering, squared-trauma camera shake with roll, 42–62ms hit-stop punch on chord smashes/overdrive/impacts, slipstream speed-lines, squash-and-stretch on the pick craft, pixel ratio capped at `2`, and a **Reduced motion / screen shake** toggle (also respects `prefers-reduced-motion`).
- **WordPress-Safe Scoping** — every CSS selector is scoped under `.sml-game-*` so it never clashes with `sml-theme` or other WordPress styles.
- **Dual Mode** — full standalone landing/HUD mode plus clean `?embed=1` iframe mode with a compact `Powered by Sandy Music Lab · GitHub` attribution.

## Repository Link Configuration

The `githubUrl` constant in [`src/config.ts`](src/config.ts) points to [davidsandyofficial/fretline-drift](https://github.com/davidsandyofficial/fretline-drift). Change it if you deploy your own fork:

```ts
export const APP_CONFIG = {
  // ...
  brandUrl: 'https://sandymusiclab.com',
  githubUrl: 'https://github.com/davidsandyofficial/fretline-drift',
};
```

## Controls

| Action | Desktop | Mobile |
| :--- | :--- | :--- |
| Switch strings (`E A D G B e`) | `←` / `→`, `A` / `D`, or `1`–`6` | Drag or tap across lanes |
| Strum / Activate Overdrive | `Space` | Tap `STRUM` / `OVERDRIVE` button |
| Pause / Resume | `P` or `Esc` | Tap `II` button |
| Mute / Unmute Audio | `M` | Tap `SFX ON` button |

## Local Development

```bash
npm install
npm run dev
```

Build the production static bundle (`dist/`):

```bash
npm run build
npm run preview
```

## Deployment

The live game is at [sandymusiclab.com/fretline-drift](https://sandymusiclab.com/fretline-drift/). The included [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) builds the game and deploys it to WPX when changes are pushed to `main`.

### Optional: Deploy your own copy to Cloudflare Pages

1. Fork or use [davidsandyofficial/fretline-drift](https://github.com/davidsandyofficial/fretline-drift) on GitHub.
2. Sign in to the [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
3. Select the repository and configure:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Click **Save and Deploy**. Cloudflare automatically serves `public/_headers` with optimal immutable caching, `application/wasm` MIME type, and WordPress `frame-ancestors` CSP headers for `sandymusiclab.com`.
5. *(Optional)* Add a custom subdomain such as `drift.sandymusiclab.com` under **Custom domains** for zero extra cost.

## WordPress Embedding (`?embed=1`)

Use the one-click **Embed** button in the standalone top bar, or paste this snippet into a WordPress **Custom HTML** block (replace the `src` URL if you deploy your own copy):

```html
<iframe
  src="https://sandymusiclab.com/fretline-drift/?embed=1"
  title="Fretline Drift — Sandy Music Lab"
  style="width:100%;height:620px;border:0;border-radius:12px;overflow:hidden;background:#090d16;"
  allow="autoplay; fullscreen"
  loading="lazy"
></iframe>
```

## Attribution & Embedding

If you host, fork, or embed this game, please keep the visible attribution link to the original live page on my site. When you embed it in an iframe, add this credit below the iframe:

```html
<p><a href="https://sandymusiclab.com/fretline-drift/">Fretline Drift</a> by David Sandy, originally published on <a href="https://sandymusiclab.com/">sandymusiclab.com</a>.</p>
```

## License

MIT — Free and open source. Created for [Sandy Music Lab](https://sandymusiclab.com).

## More from David Sandy

- [Sandy Music Lab](https://sandymusiclab.com/): guitar lessons, music resources and free tools
- [David Sandy Official](https://davidsandyofficial.com/): free browser games and business tools

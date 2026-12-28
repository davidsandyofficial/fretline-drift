import * as THREE from 'three';
import type { MusicalMode } from '../types';
import { BIOME_PALETTES, OVERDRIVE_PALETTE, type BiomePalette } from './BiomePalettes';

export interface ProceduralTextureSet {
  deckAlbedo: THREE.CanvasTexture;
  deckNormal: THREE.CanvasTexture;
  deckRoughness: THREE.CanvasTexture;
  deckAO: THREE.CanvasTexture;
  deckLightmap: THREE.CanvasTexture;
  atlasTex: THREE.CanvasTexture;
  stringNormal: THREE.CanvasTexture;
  softDotTex: THREE.CanvasTexture;
  envMap: THREE.Texture;
  biomeEnvMaps: Record<MusicalMode | 'Overdrive', THREE.Texture>;
  dispose: () => void;
}

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Generates offscreen procedural PBR textures:
 * - Luthier fret deck: longitudinal ebony/rosewood grain, brushed-nickel fret wires, subtle pearloid diamond inlays
 * - 4x anisotropy on scrolling deck maps
 * - Neutral twilight deckLightmap
 * - Packed 2-quadrant detail texture atlas for LOD pillars
 * - Helical wound-string normal map
 * - Soft radial 32x32 spark/bokeh sprite texture (no square pixels!)
 * - Twilight HDRI-style equirectangular PMREM environment map
 */
export function createProceduralTextures(renderer: THREE.WebGLRenderer): ProceduralTextureSet {
  const size = 256;
  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const laneFrac = (u * 6) % 1;
      const groove = Math.exp(-Math.pow((laneFrac - 0.5) * 6.5, 2)) * 0.44;
      // Longitudinal ebony/rosewood wood grain fibers
      const grain = Math.sin(u * 140 + Math.sin(v * 18) * 1.4) * 0.08;
      const streak = (hash2d(Math.floor(u * size), Math.floor(v * 20)) - 0.5) * 0.14;
      // Raised brushed-nickel fret wires at v = 0, 0.25, 0.5, 0.75
      const fretDist = Math.abs(((v * 4) % 1) - 0.5);
      const isFretWire = fretDist > 0.478;
      height[y * size + x] = 0.55 - groove + grain + streak + (isFretWire ? 0.42 : 0.0);
    }
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(size, size);

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  const aoCanvas = document.createElement('canvas');
  aoCanvas.width = size;
  aoCanvas.height = size;
  const aoCtx = aoCanvas.getContext('2d')!;
  const aoImg = aoCtx.createImageData(size, size);

  const sampleH = (x: number, y: number) =>
    height[((y + size) % size) * size + ((x + size) % size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const u = x / size;
      const v = y / size;
      const h = height[y * size + x];
      const laneFrac = (u * 6) % 1;
      const fretDist = Math.abs(((v * 4) % 1) - 0.5);
      const isFretWire = fretDist > 0.478;
      const isRail = u < 0.025 || u > 0.975 || laneFrac < 0.032;

      // Subtle pearloid diamond fret inlay down deck center on alternating frets
      const cx = Math.abs(u - 0.5);
      const cy = Math.abs(((v * 2) % 1) - 0.5);
      const isDiamondInlay = (cx * 3.8 + cy * 1.45) < 0.11;

      if (isFretWire) {
        // Brushed nickel fret wire
        aImg.data[idx] = 148;
        aImg.data[idx + 1] = 152;
        aImg.data[idx + 2] = 166;
      } else if (isDiamondInlay) {
        // Subtle pearloid inlay
        aImg.data[idx] = 175;
        aImg.data[idx + 1] = 182;
        aImg.data[idx + 2] = 196;
      } else {
        // Dark ebony/rosewood composite grain
        const baseLum = Math.max(10, Math.min(46, Math.round(16 + h * 24)));
        aImg.data[idx] = Math.round(baseLum * 1.12);
        aImg.data[idx + 1] = Math.round(baseLum * 0.96);
        aImg.data[idx + 2] = Math.round(baseLum * 1.24 + (isRail ? 18 : 0));
      }
      aImg.data[idx + 3] = 255;

      const dx = (sampleH(x + 1, y) - sampleH(x - 1, y)) * 2.8;
      const dy = (sampleH(x, y + 1) - sampleH(x, y - 1)) * 2.8;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      nImg.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const noiseR = (hash2d(x * 0.7, y * 0.7) - 0.5) * 22;
      const roughVal = isFretWire || isDiamondInlay || isRail
        ? Math.max(22, Math.min(72, 38 + noiseR))
        : Math.max(138, Math.min(232, 188 + noiseR));
      rImg.data[idx] = roughVal;
      rImg.data[idx + 1] = roughVal;
      rImg.data[idx + 2] = roughVal;
      rImg.data[idx + 3] = 255;

      const edgeAO = Math.min(1, Math.min(u, 1 - u) * 14);
      const fretAO = fretDist > 0.44 && !isFretWire ? 0.62 : 1.0;
      const laneAO = 0.76 + Math.abs(laneFrac - 0.5) * 0.48;
      const aoVal = Math.max(78, Math.min(255, Math.round(255 * (0.48 + 0.52 * edgeAO) * fretAO * Math.min(1, laneAO))));
      aoImg.data[idx] = aoVal;
      aoImg.data[idx + 1] = aoVal;
      aoImg.data[idx + 2] = aoVal;
      aoImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  aoCtx.putImageData(aoImg, 0, 0);

  const makeRepeat = (canvas: HTMLCanvasElement, rx: number, ry: number, srgb = false, aniso = 1) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
    tex.anisotropy = aniso;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const deckAlbedo = makeRepeat(albedoCanvas, 1, 8, true, maxAniso);
  const deckNormal = makeRepeat(normalCanvas, 1, 8, false, maxAniso);
  const deckRoughness = makeRepeat(roughCanvas, 1, 8, false, maxAniso);
  const deckAO = makeRepeat(aoCanvas, 1, 8, false, maxAniso);

  // Neutral twilight baked ambient/bounce lightmap so all biome modes tint cleanly
  const lmCanvas = document.createElement('canvas');
  lmCanvas.width = 128;
  lmCanvas.height = 128;
  const lmCtx = lmCanvas.getContext('2d')!;
  const lmGrad = lmCtx.createLinearGradient(0, 0, 128, 0);
  lmGrad.addColorStop(0.0, '#181822');
  lmGrad.addColorStop(0.24, '#5a5a6e');
  lmGrad.addColorStop(0.5, '#9ea4b8');
  lmGrad.addColorStop(0.76, '#5a5a6e');
  lmGrad.addColorStop(1.0, '#181822');
  lmCtx.fillStyle = lmGrad;
  lmCtx.fillRect(0, 0, 128, 128);
  const deckLightmap = new THREE.CanvasTexture(lmCanvas);
  deckLightmap.colorSpace = THREE.SRGBColorSpace;

  // Packed 2-quadrant procedural detail texture atlas
  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = 256;
  atlasCanvas.height = 128;
  const atCtx = atlasCanvas.getContext('2d')!;
  atCtx.fillStyle = '#2d283f';
  atCtx.fillRect(0, 0, 128, 128);
  atCtx.fillStyle = '#3f344b';
  atCtx.fillRect(128, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const x = Math.floor(hash2d(i, 1.3) * 256);
    const y = Math.floor(hash2d(i, 4.7) * 128);
    const lum = x < 128 ? 55 + Math.floor(hash2d(x, y) * 35) : 45 + Math.floor(hash2d(y, x) * 45);
    atCtx.fillStyle = `rgb(${lum}, ${lum - 6}, ${lum + 14})`;
    atCtx.fillRect(x, y, x < 128 ? 2 : 4, x < 128 ? 10 : 3);
  }
  const atlasTex = new THREE.CanvasTexture(atlasCanvas);
  atlasTex.colorSpace = THREE.SRGBColorSpace;
  atlasTex.wrapS = THREE.RepeatWrapping;
  atlasTex.wrapT = THREE.RepeatWrapping;

  // Helical wound-string normal map
  const sCanvas = document.createElement('canvas');
  sCanvas.width = 64;
  sCanvas.height = 128;
  const sCtx = sCanvas.getContext('2d')!;
  const sImg = sCtx.createImageData(64, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 64; x++) {
      const idx = (y * 64 + x) * 4;
      const coil = Math.sin((y / 128) * Math.PI * 32 + (x / 64) * Math.PI * 2);
      sImg.data[idx] = 128;
      sImg.data[idx + 1] = Math.round((coil * 0.45 + 0.5) * 255);
      sImg.data[idx + 2] = 235;
      sImg.data[idx + 3] = 255;
    }
  }
  sCtx.putImageData(sImg, 0, 0);
  const stringNormal = makeRepeat(sCanvas, 1, 42);

  // Soft 32x32 radial sprite texture for sparks & foreground bokeh orbs
  const dotCanvas = document.createElement('canvas');
  dotCanvas.width = 32;
  dotCanvas.height = 32;
  const dCtx = dotCanvas.getContext('2d')!;
  const dg = dCtx.createRadialGradient(16, 16, 1, 16, 16, 16);
  dg.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  dg.addColorStop(0.32, 'rgba(255, 255, 255, 0.72)');
  dg.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  dCtx.fillStyle = dg;
  dCtx.fillRect(0, 0, 32, 32);
  const softDotTex = new THREE.CanvasTexture(dotCanvas);

  // Per-biome procedural PMREM equirectangular environment maps (Major, Minor, Dorian, Overdrive)
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const buildBiomeEnv = (pal: BiomePalette): THREE.Texture => {
    const envCanvas = document.createElement('canvas');
    envCanvas.width = 256;
    envCanvas.height = 128;
    const eCtx = envCanvas.getContext('2d')!;
    const grad = eCtx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0.0, '#' + pal.zenith.getHexString());
    grad.addColorStop(0.30, '#' + pal.midSky.getHexString());
    grad.addColorStop(0.47, '#' + pal.horizon.getHexString());
    grad.addColorStop(0.52, '#' + pal.sunCore.getHexString());
    grad.addColorStop(0.60, '#' + pal.rockLight.getHexString());
    grad.addColorStop(1.0, '#' + pal.basinMist.getHexString());
    eCtx.fillStyle = grad;
    eCtx.fillRect(0, 0, 256, 128);

    const sunHex = pal.sunCore;
    const sunGlow = eCtx.createRadialGradient(128, 63, 2, 128, 63, 36);
    sunGlow.addColorStop(0.0, `rgba(${Math.round(sunHex.r * 255)}, ${Math.round(sunHex.g * 255)}, ${Math.round(sunHex.b * 255)}, 1.0)`);
    sunGlow.addColorStop(0.35, `rgba(${Math.round(pal.horizon.r * 255)}, ${Math.round(pal.horizon.g * 255)}, ${Math.round(pal.horizon.b * 255)}, 0.72)`);
    sunGlow.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    eCtx.fillStyle = sunGlow;
    eCtx.fillRect(80, 24, 96, 80);

    const aur = pal.aurora;
    const rimGlow = eCtx.createRadialGradient(45, 48, 3, 45, 48, 48);
    rimGlow.addColorStop(0.0, `rgba(${Math.round(aur.r * 255)}, ${Math.round(aur.g * 255)}, ${Math.round(aur.b * 255)}, 0.55)`);
    rimGlow.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    eCtx.fillStyle = rimGlow;
    eCtx.fillRect(0, 0, 100, 96);

    const equirect = new THREE.CanvasTexture(envCanvas);
    equirect.mapping = THREE.EquirectangularReflectionMapping;
    equirect.colorSpace = THREE.SRGBColorSpace;
    const env = pmrem.fromEquirectangular(equirect).texture;
    equirect.dispose();
    return env;
  };

  const biomeEnvMaps: Record<MusicalMode | 'Overdrive', THREE.Texture> = {
    Major: buildBiomeEnv(BIOME_PALETTES.Major),
    Minor: buildBiomeEnv(BIOME_PALETTES.Minor),
    Dorian: buildBiomeEnv(BIOME_PALETTES.Dorian),
    Overdrive: buildBiomeEnv(OVERDRIVE_PALETTE),
  };
  pmrem.dispose();

  const envMap = biomeEnvMaps.Major;

  return {
    deckAlbedo,
    deckNormal,
    deckRoughness,
    deckAO,
    deckLightmap,
    atlasTex,
    stringNormal,
    softDotTex,
    envMap,
    biomeEnvMaps,
    dispose: () => {
      deckAlbedo.dispose();
      deckNormal.dispose();
      deckRoughness.dispose();
      deckAO.dispose();
      deckLightmap.dispose();
      atlasTex.dispose();
      stringNormal.dispose();
      softDotTex.dispose();
      biomeEnvMaps.Major.dispose();
      biomeEnvMaps.Minor.dispose();
      biomeEnvMaps.Dorian.dispose();
      biomeEnvMaps.Overdrive.dispose();
    },
  };
}

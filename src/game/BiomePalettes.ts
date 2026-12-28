import * as THREE from 'three';
import type { MusicalMode } from '../types';

export interface BiomePalette {
  zenith: THREE.Color;
  midSky: THREE.Color;
  horizon: THREE.Color;
  sunCore: THREE.Color;
  aurora: THREE.Color;
  rockDark: THREE.Color;
  rockLight: THREE.Color;
  ridge: THREE.Color;
  basinMist: THREE.Color;
  fog: THREE.Color;
  fogDensity: number;
  bassHex: number;
  trebleHex: number;
  haloHex: number;
}

export const BIOME_PALETTES: Record<MusicalMode, BiomePalette> = {
  Major: {
    // Golden-Hour Twilight Canyon
    zenith: new THREE.Color(0x0a0f24),
    midSky: new THREE.Color(0x281e46),
    horizon: new THREE.Color(0xf28c52),
    sunCore: new THREE.Color(0xfff1c4),
    aurora: new THREE.Color(0x38d9c0),
    rockDark: new THREE.Color(0x161124),
    rockLight: new THREE.Color(0x4c2944),
    ridge: new THREE.Color(0xf4a261),
    basinMist: new THREE.Color(0x0d152a),
    fog: new THREE.Color(0x1d1630),
    fogDensity: 0.0075,
    bassHex: 0xf4a261,
    trebleHex: 0x38d9c0,
    haloHex: 0xffe099,
  },
  Minor: {
    // Electric Midnight Indigo — stark cool/crimson contrast vs Major & Dorian
    zenith: new THREE.Color(0x040714),
    midSky: new THREE.Color(0x11153a),
    horizon: new THREE.Color(0xe13d78),
    sunCore: new THREE.Color(0xffb3d1),
    aurora: new THREE.Color(0x49c6ff),
    rockDark: new THREE.Color(0x090b1d),
    rockLight: new THREE.Color(0x241748),
    ridge: new THREE.Color(0x56c8ff),
    basinMist: new THREE.Color(0x060b1c),
    fog: new THREE.Color(0x0b0e26),
    fogDensity: 0.0085,
    bassHex: 0xff528b,
    trebleHex: 0x49d4ff,
    haloHex: 0xc8ecff,
  },
  Dorian: {
    // Emerald & Amber Dusk Mesa
    zenith: new THREE.Color(0x071a1c),
    midSky: new THREE.Color(0x123a40),
    horizon: new THREE.Color(0xdf9444),
    sunCore: new THREE.Color(0xffe6a8),
    aurora: new THREE.Color(0x4ef0a8),
    rockDark: new THREE.Color(0x0c1a1c),
    rockLight: new THREE.Color(0x1e403c),
    ridge: new THREE.Color(0x4ef0a8),
    basinMist: new THREE.Color(0x08191d),
    fog: new THREE.Color(0x0e2326),
    fogDensity: 0.0078,
    bassHex: 0xf6b952,
    trebleHex: 0x4ef0a8,
    haloHex: 0xd8ffe6,
  },
};

export const OVERDRIVE_PALETTE: BiomePalette = {
  zenith: new THREE.Color(0x051829),
  midSky: new THREE.Color(0x103c58),
  horizon: new THREE.Color(0x42ffe2),
  sunCore: new THREE.Color(0xffffff),
  aurora: new THREE.Color(0xffe484),
  rockDark: new THREE.Color(0x091624),
  rockLight: new THREE.Color(0x183c54),
  ridge: new THREE.Color(0x42ffe2),
  basinMist: new THREE.Color(0x061b29),
  fog: new THREE.Color(0x0a2538),
  fogDensity: 0.0068,
  bassHex: 0xffe07d,
  trebleHex: 0x42ffe2,
  haloHex: 0xffffff,
};

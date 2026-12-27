import * as THREE from 'three';
import type { MusicalMode } from '../types';

export interface BiomePalette {
  zenith: THREE.Color;
  midSky: THREE.Color;
  horizon: THREE.Color;
  sunCore: THREE.Color;
  ridge: THREE.Color;
  basinMist: THREE.Color;
  haloHex: number;
  bassHex: number;
  trebleHex: number;
}

/**
 * Dynamic art-direction biome palettes tied to the player's selected musical mode.
 */
export const BIOME_PALETTES: Record<MusicalMode, BiomePalette> = {
  Major: {
    // Golden-hour amber canyon
    zenith: new THREE.Color(0x090d18),
    midSky: new THREE.Color(0x281b38),
    horizon: new THREE.Color(0xd96b43),
    sunCore: new THREE.Color(0xffd085),
    ridge: new THREE.Color(0xf4a261),
    basinMist: new THREE.Color(0x3a2030),
    haloHex: 0xffd085,
    bassHex: 0xf4a261,
    trebleHex: 0x38d9c0,
  },
  Minor: {
    // Deep aurora indigo
    zenith: new THREE.Color(0x050816),
    midSky: new THREE.Color(0x1b1947),
    horizon: new THREE.Color(0x5248b8),
    sunCore: new THREE.Color(0x9be7ff),
    ridge: new THREE.Color(0x6c8cff),
    basinMist: new THREE.Color(0x1b1a3d),
    haloHex: 0x8ae8ff,
    bassHex: 0x7c8cff,
    trebleHex: 0x45f0d8,
  },
  Dorian: {
    // Misty jade & copper peaks
    zenith: new THREE.Color(0x061316),
    midSky: new THREE.Color(0x123236),
    horizon: new THREE.Color(0x2d8b7d),
    sunCore: new THREE.Color(0xf0b27a),
    ridge: new THREE.Color(0x3ad1b2),
    basinMist: new THREE.Color(0x163335),
    haloHex: 0xf0b27a,
    bassHex: 0xe6955a,
    trebleHex: 0x3ad1b2,
  },
};

export const OVERDRIVE_PALETTE: BiomePalette = {
  zenith: new THREE.Color(0x041219),
  midSky: new THREE.Color(0x133844),
  horizon: new THREE.Color(0x28c9b0),
  sunCore: new THREE.Color(0xfff0b3),
  ridge: new THREE.Color(0x38f0d2),
  basinMist: new THREE.Color(0x123438),
  haloHex: 0x56ffe2,
  bassHex: 0xffe49e,
  trebleHex: 0x38f0d2,
};

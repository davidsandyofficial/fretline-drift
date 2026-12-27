export type MusicalKey = 'C' | 'D' | 'E' | 'F' | 'G' | 'A';
export type MusicalMode = 'Major' | 'Minor' | 'Dorian';
export type BpmTier = 96 | 118 | 140;
export type QualityTier = 'low' | 'balanced' | 'ultra';

export type GamePhase = 'menu' | 'playing' | 'paused' | 'gameover';

export interface RunSettings {
  key: MusicalKey;
  mode: MusicalMode;
  bpm: BpmTier;
  quality: QualityTier;
}

export interface HudSnapshot {
  phase: GamePhase;
  score: number;
  combo: number;
  maxCombo: number;
  multiplier: number;
  overdriveCharge: number; // 0..1
  overdriveActive: boolean;
  accuracy: number; // 0..100
  hits: number;
  misses: number;
  dodges: number;
  timeRemaining: number;
  progress: number; // 0..1
  muted: boolean;
  activeLane: number;
  beatPulse: number; // 0..1
  grade: 'S+' | 'S' | 'A' | 'B' | 'C';
  settings: RunSettings;
}

export interface RunSummary {
  score: number;
  maxCombo: number;
  accuracy: number;
  hits: number;
  misses: number;
  dodges: number;
  grade: 'S+' | 'S' | 'A' | 'B' | 'C';
  key: MusicalKey;
  mode: MusicalMode;
  bpm: BpmTier;
}

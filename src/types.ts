export type MusicalKey = 'C' | 'D' | 'E' | 'F' | 'G' | 'A';
export type MusicalMode = 'Major' | 'Minor' | 'Dorian';
export type BpmTier = 96 | 118 | 140;
export type QualityTier = 'low' | 'balanced' | 'ultra';
export type SongId = 'floor' | 'threadbare' | 'refuge' | 'synth';

export type GamePhase = 'menu' | 'playing' | 'paused' | 'gameover';
export type TimingGrade = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS' | 'CLOSE!' | 'ACTIVE!';
export type TimingDrift = 'EARLY' | 'LATE' | '';
export type SongSection = 'INTRO' | 'VERSE' | 'CHORUS' | 'BRIDGE' | 'FINALE';

export interface SongTrack {
  id: SongId;
  title: string;
  artist: string;
  audioUrl: string | null;
  spotifyUrl: string | null;
  bpm: number;
  firstBeatOffset: number;
  defaultKey: MusicalKey;
  defaultMode: MusicalMode;
  durationSec: number;
}

export interface RunSettings {
  song: SongId;
  key: MusicalKey;
  mode: MusicalMode;
  bpm: BpmTier;
  quality: QualityTier;
  dailyChallenge: boolean;
}

export interface TimingFeedback {
  grade: TimingGrade;
  drift: TimingDrift;
  seq: number;
}

export interface BannerFeedback {
  text: string;
  seq: number;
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
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  section: SongSection;
  timeRemaining: number;
  progress: number; // 0..1
  muted: boolean;
  activeLane: number;
  activeBpm: number;
  beatPulse: number; // 0..1
  grade: 'S+' | 'S' | 'A' | 'B' | 'C';
  lastTiming: TimingFeedback | null;
  banner: BannerFeedback | null;
  dailyLabel: string;
  seed: number;
  targetScore: number | null;
  contextLost: boolean;
  audioLoading: boolean;
  calibrationMs: number;
  colorblindMode: boolean;
  settings: RunSettings;
}

export interface RunSummary {
  score: number;
  maxCombo: number;
  accuracy: number;
  hits: number;
  misses: number;
  dodges: number;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  grade: 'S+' | 'S' | 'A' | 'B' | 'C';
  song: SongId;
  key: MusicalKey;
  mode: MusicalMode;
  bpm: number;
  dailyChallenge: boolean;
  dailyLabel: string;
  seed: number;
  personalBest: number;
  isNewBest: boolean;
}

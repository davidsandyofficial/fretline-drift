export type MusicalKey = 'C' | 'D' | 'E' | 'F' | 'G' | 'A';
export type MusicalMode = 'Major' | 'Minor' | 'Dorian';
export type BpmTier = 96 | 118 | 140;
export type QualityTier = 'low' | 'balanced' | 'ultra';

export type GamePhase = 'menu' | 'playing' | 'paused' | 'gameover';
export type TimingGrade = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS' | 'CLOSE!' | 'ACTIVE!';
export type TimingDrift = 'EARLY' | 'LATE' | '';
export type SongSection = 'INTRO' | 'VERSE' | 'CHORUS' | 'BRIDGE' | 'FINALE';

export interface RunSettings {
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
  beatPulse: number; // 0..1
  grade: 'S+' | 'S' | 'A' | 'B' | 'C';
  lastTiming: TimingFeedback | null;
  banner: BannerFeedback | null;
  dailyLabel: string;
  targetScore: number | null;
  contextLost: boolean;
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
  key: MusicalKey;
  mode: MusicalMode;
  bpm: BpmTier;
  dailyChallenge: boolean;
  dailyLabel: string;
  targetScore: number | null;
  personalBest: number;
  isNewBest: boolean;
}

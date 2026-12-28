export type GamePhase = 'menu' | 'playing' | 'paused' | 'gameover';

export type MusicalKey = 'C' | 'D' | 'E' | 'F' | 'G' | 'A';
export type MusicalMode = 'Major' | 'Minor' | 'Dorian';
export type BpmTier = 96 | 118 | 140;
export type QualityTier = 'ultra' | 'balanced' | 'low';
export type SongSection = 'INTRO' | 'VERSE' | 'CHORUS' | 'BRIDGE' | 'FINALE';
export type SongId = 'floor' | 'threadbare' | 'refuge' | 'synth';
export type LaneMode = '4lane' | '6string';
export type ControlMode = 'slide' | 'tap' | 'classic' | 'mic';
export type MicStatus = 'idle' | 'starting' | 'active' | 'denied' | 'unavailable';

export interface MicReading {
  freq: number;
  cents: number;
  lane: number | null;
  stringLabel: string;
  rms: number;
  clarity: number;
}

export type TimingGrade = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS' | 'ACTIVE!' | 'CLOSE!';
export type TimingDrift = 'EARLY' | 'LATE' | '';

export interface TimingFeedback {
  grade: TimingGrade;
  drift: TimingDrift;
  seq: number;
}

export interface BannerFeedback {
  text: string;
  seq: number;
}

export interface SongTrack {
  id: SongId;
  title: string;
  artist: string;
  audioUrl: string | null;
  chartUrl: string | null;
  spotifyUrl: string | null;
  bpm: number;
  firstBeatOffset: number;
  defaultKey: MusicalKey;
  defaultMode: MusicalMode;
  durationSec: number;
}

export interface SongChartNote {
  t: number;
  lane: number; // 0..5 normalized lane
  dur: number; // 0 for tap, >= 0.45s for hold rail
  kind: 'tap' | 'hold' | 'chord';
  strength: number;
  lanes?: number[];
}

export interface SongChartSection {
  name: SongSection;
  start: number;
  end: number;
  energy: number;
}

export interface SongChartData {
  version: number;
  songId: Exclude<SongId, 'synth'>;
  title: string;
  artist: string;
  bpm: number;
  firstBeatOffset: number;
  durationSec: number;
  totalNotes: number;
  holdNotes: number;
  chordNotes: number;
  avgNotesPerSec: number;
  detectedKey?: string;
  detectedMode?: string;
  rootMidi?: number;
  sections: SongChartSection[];
  notes: SongChartNote[];
}

export interface DailyStreakState {
  streak: number;
  bestStreak: number;
  lastPlayedDate: string | null;
  freezeAvailable: boolean;
  freezeUsedDate: string | null;
}

export interface RunSettings {
  song: SongId;
  key: MusicalKey;
  mode: MusicalMode;
  bpm: BpmTier;
  quality: QualityTier;
  dailyChallenge: boolean;
  laneMode: LaneMode;
  controlMode: ControlMode;
}

export interface HudSnapshot {
  phase: GamePhase;
  score: number;
  combo: number;
  maxCombo: number;
  multiplier: number;
  overdriveCharge: number; // 0..1
  overdriveActive: boolean;
  accuracy: number;
  hits: number;
  misses: number;
  dodges: number;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  section: SongSection;
  timeRemaining: number;
  progress: number;
  muted: boolean;
  activeLane: number;
  laneCount: number;
  activeLanesDown: boolean[];
  activeHoldLane: number | null;
  approachingHold: boolean;
  activeBpm: number;
  beatPulse: number;
  grade: 'S+' | 'S' | 'A' | 'B' | 'C';
  lastTiming: TimingFeedback | null;
  banner: BannerFeedback | null;
  dailyLabel: string;
  seed: number;
  targetScore: number | null;
  contextLost: boolean;
  audioLoading: boolean;
  calibrationMs: number;
  micLatencyMs: number;
  micStatus: MicStatus;
  micActiveLane: number | null;
  colorblindMode: boolean;
  settings: RunSettings;
  dailyStreak: DailyStreakState;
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
  laneMode: LaneMode;
  controlMode: ControlMode;
  segmentEmojis: string;
  dailyStreak: DailyStreakState;
}

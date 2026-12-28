import { SONG_TRACKS } from '../config';
import type { DailyStreakState, LaneMode, SongChartData, SongId, SongSection } from '../types';

export type ChartEventKind = 'gem' | 'chord' | 'sustain' | 'obstacle';

export interface ChartEvent {
  kind: ChartEventKind;
  lane: number;
  lengthBeats?: number;
}

const chartCache = new Map<SongId, SongChartData>();

/**
 * Load and cache a pre-analyzed song-synced note chart JSON for one of David's real songs.
 */
export async function loadSongChart(songId: SongId): Promise<SongChartData | null> {
  const track = SONG_TRACKS[songId];
  if (!track || !track.chartUrl) return null;
  const cached = chartCache.get(songId);
  if (cached) return cached;
  try {
    const res = await fetch(track.chartUrl);
    if (!res.ok) return null;
    const data = (await res.json()) as SongChartData;
    if (!data || !Array.isArray(data.notes)) return null;
    chartCache.set(songId, data);
    return data;
  } catch {
    return null;
  }
}

/**
 * Fold a normalized 0..5 musical lane cleanly into 0..3 (4-lane mode) or 0..5 (6-string mode).
 * Preserves low-freq -> left, mid -> middle, bright/high -> right.
 */
export function foldLane(lane6: number, laneMode: LaneMode): number {
  const clamped = Math.max(0, Math.min(5, Math.round(lane6)));
  if (laneMode === '6string') return clamped;
  // [0, 0, 1, 2, 3, 3] keeps thumb ergonomics balanced across 4 lanes
  const map4 = [0, 0, 1, 2, 3, 3] as const;
  return map4[clamped];
}

/**
 * Unsigned 32-bit FNV-1a string hash.
 * Avoids JS floating-point precision loss above Number.MAX_SAFE_INTEGER.
 */
export function hashStringToUint32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) || 1;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Returns the player's local calendar date in YYYY-MM-DD format.
 */
export function getTodayDailyLabel(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isValidDateLabel(label: string | null | undefined): label is string {
  return Boolean(label && /^\d{4}-\d{2}-\d{2}$/.test(label));
}

export function getDailySeed(dateLabel?: string): number {
  const label = isValidDateLabel(dateLabel) ? dateLabel : getTodayDailyLabel();
  return hashStringToUint32(`fretline-drift-daily-${label}`);
}

export function generateRandomSeed(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return (buf[0] >>> 0) || 1;
  }
  return ((Math.floor(Math.random() * 0xffffffff) >>> 0) || 1);
}

/**
 * Tension-and-release phrasing for 60s Synth Jam:
 * Intro (0-8s) -> Build/Verse (8-22s) -> Chorus Drop (22-36s) -> Breakdown/Bridge (36-46s) -> Finale Peak (46-60s)
 */
export function getSongSection(runTime: number, chart?: SongChartData | null): SongSection {
  if (chart && chart.sections.length > 0) {
    for (const sec of chart.sections) {
      if (runTime >= sec.start && runTime < sec.end) return sec.name;
    }
    return chart.sections[chart.sections.length - 1].name;
  }
  if (runTime < 8) return 'INTRO';
  if (runTime < 22) return 'VERSE';
  if (runTime < 36) return 'CHORUS';
  if (runTime < 46) return 'BRIDGE';
  return 'FINALE';
}

const STREAK_STORAGE_KEY = 'sml_fd_daily_streak_v1';

function parseDateDays(label: string): number {
  const [y, m, d] = label.split('-').map(Number);
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86400000);
}

export function readDailyStreak(): DailyStreakState {
  const fallback: DailyStreakState = {
    streak: 0,
    bestStreak: 0,
    lastPlayedDate: null,
    freezeAvailable: true,
    freezeUsedDate: null,
  };
  try {
    const raw = localStorage.getItem(STREAK_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DailyStreakState>;
    return {
      streak: Math.max(0, Math.floor(Number(parsed.streak) || 0)),
      bestStreak: Math.max(0, Math.floor(Number(parsed.bestStreak) || 0)),
      lastPlayedDate: isValidDateLabel(parsed.lastPlayedDate) ? parsed.lastPlayedDate : null,
      freezeAvailable: parsed.freezeAvailable !== false,
      freezeUsedDate: isValidDateLabel(parsed.freezeUsedDate) ? parsed.freezeUsedDate : null,
    };
  } catch {
    return fallback;
  }
}

/**
 * Record a completed run for today's local date.
 * Includes 1 automatic Streak Freeze that protects the streak across a single missed calendar day,
 * and recharges after 7 consecutive days.
 */
export function recordDailyPlay(todayLabel = getTodayDailyLabel()): DailyStreakState {
  const cur = readDailyStreak();
  if (cur.lastPlayedDate === todayLabel) {
    return cur;
  }

  let nextStreak = 1;
  let freezeAvailable = cur.freezeAvailable;
  let freezeUsedDate = cur.freezeUsedDate;

  if (cur.lastPlayedDate) {
    const diffDays = parseDateDays(todayLabel) - parseDateDays(cur.lastPlayedDate);
    if (diffDays === 1) {
      nextStreak = cur.streak + 1;
    } else if (diffDays === 2 && cur.freezeAvailable && cur.streak > 0) {
      // Auto-protect across 1 missed calendar day using the Streak Freeze
      nextStreak = cur.streak + 1;
      freezeAvailable = false;
      freezeUsedDate = todayLabel;
    } else if (diffDays <= 0) {
      nextStreak = Math.max(1, cur.streak);
    } else {
      nextStreak = 1;
      freezeAvailable = true;
      freezeUsedDate = null;
    }
  }

  if (nextStreak > 0 && nextStreak % 7 === 0) {
    freezeAvailable = true;
  }

  const next: DailyStreakState = {
    streak: nextStreak,
    bestStreak: Math.max(cur.bestStreak, nextStreak),
    lastPlayedDate: todayLabel,
    freezeAvailable,
    freezeUsedDate,
  };

  try {
    localStorage.setItem(STREAK_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage restrictions
  }
  return next;
}

/**
 * Generates varied musical beat events for Synth Jam across
 * INTRO (sparse) -> VERSE (build) -> CHORUS (full drop) -> BRIDGE (sustain breather) -> FINALE (peak).
 */
export class ChartGenerator {
  private rand: () => number;
  private arpStep = 0;

  constructor(seed: number = generateRandomSeed()) {
    this.rand = mulberry32(seed >>> 0);
    this.arpStep = 0;
  }

  public reset(seed: number): void {
    this.rand = mulberry32((seed >>> 0) || 1);
    this.arpStep = 0;
  }

  public nextBeatEvents(beatIdx: number, section: SongSection): ChartEvent[] {
    const events: ChartEvent[] = [];
    const barBeat = beatIdx % 4;
    const arpeggios = [
      [0, 2, 4, 5],
      [5, 4, 2, 0],
      [1, 3, 4, 2],
      [0, 1, 3, 5],
    ];
    const phrase = arpeggios[Math.floor(beatIdx / 4) % arpeggios.length];
    const lane = phrase[barBeat];

    if (section === 'INTRO') {
      if (barBeat === 0 || barBeat === 2) {
        events.push({ kind: 'gem', lane });
      }
      return events;
    }

    if (section === 'VERSE') {
      if (barBeat === 0 && beatIdx % 8 === 0) {
        events.push({ kind: 'chord', lane: 2 });
        return events;
      }
      if (barBeat === 2 && beatIdx % 8 === 6) {
        events.push({ kind: 'sustain', lane, lengthBeats: 1.5 });
      } else {
        events.push({ kind: 'gem', lane });
      }
      return events;
    }

    if (section === 'CHORUS') {
      if (barBeat === 0) {
        events.push({ kind: 'chord', lane: 2 });
        return events;
      }
      if (barBeat === 1 && this.rand() < 0.45) {
        events.push({ kind: 'sustain', lane, lengthBeats: 1.5 });
      } else {
        events.push({ kind: 'gem', lane });
      }
      return events;
    }

    if (section === 'BRIDGE') {
      // Breakdown breather: expressive long hold rails!
      if (barBeat === 0) {
        const sustainLane = (this.arpStep++ % 4) + 1;
        events.push({ kind: 'sustain', lane: sustainLane, lengthBeats: 2.0 });
      } else if (barBeat === 3) {
        events.push({ kind: 'gem', lane });
      }
      return events;
    }

    // FINALE: high-energy arpeggio sweep + chord drop!
    if (barBeat === 0) {
      events.push({ kind: 'chord', lane: 2 });
    } else if (barBeat === 2 && this.rand() < 0.35) {
      events.push({ kind: 'sustain', lane, lengthBeats: 1.25 });
    } else {
      events.push({ kind: 'gem', lane });
    }
    return events;
  }
}

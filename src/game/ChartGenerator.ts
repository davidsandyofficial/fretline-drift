import type { SongSection } from '../types';

export type ChartEventKind = 'gem' | 'chord' | 'sustain' | 'obstacle';

export interface ChartEvent {
  kind: ChartEventKind;
  lane: number;
  lengthBeats?: number;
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

export function getSongSection(runTime: number): SongSection {
  if (runTime < 10) return 'INTRO';
  if (runTime < 25) return 'VERSE';
  if (runTime < 42) return 'CHORUS';
  if (runTime < 52) return 'BRIDGE';
  return 'FINALE';
}

/**
 * Generates varied musical beat events ramping across INTRO -> VERSE -> CHORUS -> BRIDGE -> FINALE.
 * Guarantees obstacles never spawn on the same lane as a sustain/hold phrase.
 * Every run is driven by a deterministic 32-bit unsigned seed so Challenge Share links match exactly.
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
      events.push({ kind: 'gem', lane });
      if (barBeat === 2 && this.rand() < 0.65) {
        events.push({ kind: 'obstacle', lane: (lane + 2) % 6 });
      }
      return events;
    }

    if (section === 'CHORUS') {
      if (barBeat === 0) {
        events.push({ kind: 'chord', lane: 2 });
        return events;
      }
      if (barBeat === 1 && this.rand() < 0.42) {
        events.push({ kind: 'sustain', lane, lengthBeats: 1.5 });
      } else {
        events.push({ kind: 'gem', lane });
      }
      if (barBeat === 3) {
        events.push({ kind: 'obstacle', lane: (lane + 3) % 6 });
      }
      return events;
    }

    if (section === 'BRIDGE') {
      if (barBeat === 0) {
        // Explicit sustainLane prevents uncatchable same-lane obstacle collision
        const sustainLane = (this.arpStep++ % 4) + 1;
        events.push({ kind: 'sustain', lane: sustainLane, lengthBeats: 2.0 });
        if (this.rand() < 0.7) {
          events.push({ kind: 'obstacle', lane: (sustainLane + 2) % 6 });
        }
      } else if (barBeat === 2) {
        events.push({ kind: 'gem', lane });
      }
      return events;
    }

    // FINALE: high-energy arpeggio sweep + chord drop!
    if (barBeat === 0) {
      events.push({ kind: 'chord', lane: 2 });
    } else {
      events.push({ kind: 'gem', lane });
      if (barBeat === 2) {
        events.push({ kind: 'obstacle', lane: (lane + 3) % 6 });
      }
    }
    return events;
  }
}

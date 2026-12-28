import './ui/styles.css';
import { isValidDateLabel } from './game/ChartGenerator';
import type { BpmTier, MusicalKey, MusicalMode, SongId } from './types';
import { GameUI, type InitialChallengeParams } from './ui/GameUI';

const VALID_KEYS: MusicalKey[] = ['C', 'D', 'E', 'F', 'G', 'A'];
const VALID_MODES: MusicalMode[] = ['Major', 'Minor', 'Dorian'];
const VALID_BPMS: BpmTier[] = [96, 118, 140];
const VALID_SONGS: SongId[] = ['floor', 'threadbare', 'refuge', 'synth'];

function parseChallengeParams(params: URLSearchParams): InitialChallengeParams {
  const rawKey = params.get('key')?.toUpperCase() as MusicalKey | undefined;
  const rawScale = params.get('scale');
  const rawMode = params.get('mode');
  const rawSong = params.get('song')?.toLowerCase() as SongId | undefined;
  const rawBpm = Number(params.get('bpm'));
  const rawTarget = Number(params.get('target'));
  const rawSeed = Number(params.get('seed'));
  const rawDate = params.get('date') || params.get('d');

  // Support both new `scale=Minor&mode=challenge|daily` and legacy `mode=Minor&daily=1`
  const scaleCandidate = rawScale || rawMode || '';
  const modeMatch = VALID_MODES.find((m) => m.toLowerCase() === scaleCandidate.toLowerCase());

  const isDaily =
    params.get('daily') === '1' ||
    (rawMode || '').toLowerCase() === 'daily';

  const songMatch = rawSong && VALID_SONGS.includes(rawSong) ? rawSong : undefined;
  const seed = Number.isFinite(rawSeed) && rawSeed > 0 ? (Math.floor(rawSeed) >>> 0) : undefined;
  const dateLabel = isValidDateLabel(rawDate) ? rawDate : undefined;

  return {
    song: songMatch,
    key: rawKey && VALID_KEYS.includes(rawKey) ? rawKey : undefined,
    mode: modeMatch,
    bpm: VALID_BPMS.includes(rawBpm as BpmTier) ? (rawBpm as BpmTier) : undefined,
    dailyChallenge: isDaily ? true : undefined,
    dailyDate: dateLabel,
    seed,
    targetScore: Number.isFinite(rawTarget) && rawTarget > 0 ? Math.round(rawTarget) : undefined,
  };
}

const root = document.getElementById('sml-game-app');
if (root) {
  const params = new URLSearchParams(window.location.search);
  const isEmbed = params.get('embed') === '1';
  new GameUI(root, isEmbed, parseChallengeParams(params));

  if ('serviceWorker' in navigator && !isEmbed && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Silently ignore registration failures in restricted browser contexts
      });
    });
  }
}

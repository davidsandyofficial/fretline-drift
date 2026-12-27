import './ui/styles.css';
import type { BpmTier, MusicalKey, MusicalMode } from './types';
import { GameUI, type InitialChallengeParams } from './ui/GameUI';

const VALID_KEYS: MusicalKey[] = ['C', 'D', 'E', 'F', 'G', 'A'];
const VALID_MODES: MusicalMode[] = ['Major', 'Minor', 'Dorian'];
const VALID_BPMS: BpmTier[] = [96, 118, 140];

function parseChallengeParams(params: URLSearchParams): InitialChallengeParams {
  const rawKey = params.get('key')?.toUpperCase() as MusicalKey | undefined;
  const rawMode = params.get('mode');
  const rawBpm = Number(params.get('bpm'));
  const rawTarget = Number(params.get('target'));

  const modeMatch = VALID_MODES.find((m) => m.toLowerCase() === (rawMode || '').toLowerCase());
  return {
    key: rawKey && VALID_KEYS.includes(rawKey) ? rawKey : undefined,
    mode: modeMatch,
    bpm: VALID_BPMS.includes(rawBpm as BpmTier) ? (rawBpm as BpmTier) : undefined,
    dailyChallenge: params.get('daily') === '1' ? true : undefined,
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

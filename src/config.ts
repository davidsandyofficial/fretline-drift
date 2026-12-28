import type { SongId, SongTrack } from './types';

export const APP_CONFIG = {
  version: '2.0.0',
  title: 'Fretline Drift',
  brandName: 'Sandy Music Lab',
  brandUrl: 'https://sandymusiclab.com',
  canonicalUrl: 'https://sandymusiclab.com/tools/fretline-drift/',
  githubUrl: 'https://github.com/davidsandyofficial/fretline-drift',
  githubLabel: 'GitHub',
  xShareHashtags: 'FretlineDrift,SandyMusicLab,Guitar',
  runDurationSeconds: 60,
  laneCount: 6,
  laneLabels6: ['E', 'A', 'D', 'G', 'B', 'e'] as const,
  laneKeys6: ['1', '2', '3', '4', '5', '6'] as const,
  laneLabels4: ['A', 'S', 'D', 'F'] as const,
  laneNames4: ['Low', 'Mid-L', 'Mid-H', 'High'] as const,
  laneLabels: ['E', 'A', 'D', 'G', 'B', 'e'] as const,
  colorblindLaneSymbols: ['◆', '◆', '◆', '■', '■', '■'] as const,
  colorblindLaneSymbols4: ['◆', '●', '▲', '■'] as const,
} as const;

export const SONG_TRACKS: Record<SongId, SongTrack> = {
  floor: {
    id: 'floor',
    title: 'Floor',
    artist: 'David Sandy',
    audioUrl: './audio/floor.mp3',
    chartUrl: './charts/floor.json',
    spotifyUrl: 'https://open.spotify.com/track/75ThIEuNKcLA3TF0YJ8Bz9',
    bpm: 126,
    firstBeatOffset: 0.11,
    defaultKey: 'C',
    defaultMode: 'Minor',
    durationSec: 238.6,
  },
  threadbare: {
    id: 'threadbare',
    title: 'Threadbare',
    artist: 'David Sandy',
    audioUrl: './audio/threadbare.mp3',
    chartUrl: './charts/threadbare.json',
    spotifyUrl: 'https://open.spotify.com/track/2sxEhbQokpFQvGA77t1t6i',
    bpm: 101,
    firstBeatOffset: 0.018,
    defaultKey: 'D',
    defaultMode: 'Major',
    durationSec: 181.84,
  },
  refuge: {
    id: 'refuge',
    title: 'You Are My Refuge',
    artist: 'David Sandy',
    audioUrl: './audio/you-are-my-refuge.mp3',
    chartUrl: './charts/you-are-my-refuge.json',
    spotifyUrl: 'https://open.spotify.com/track/4daQnnYLtyO9ID2BMZQJW7',
    bpm: 75,
    firstBeatOffset: 0.12,
    defaultKey: 'D',
    defaultMode: 'Major',
    durationSec: 284.92,
  },
  synth: {
    id: 'synth',
    title: 'Synth Jam',
    artist: 'Procedural Web Audio',
    audioUrl: null,
    chartUrl: null,
    spotifyUrl: null,
    bpm: 118,
    firstBeatOffset: 0,
    defaultKey: 'D',
    defaultMode: 'Major',
    durationSec: 60,
  },
};

export const SONG_ORDER: SongId[] = ['floor', 'threadbare', 'refuge', 'synth'];

export const OPEN_GUITAR_STRINGS = [
  { lane: 0, label: 'E', name: 'E2', hz: 82.41 },
  { lane: 1, label: 'A', name: 'A2', hz: 110.0 },
  { lane: 2, label: 'D', name: 'D3', hz: 146.83 },
  { lane: 3, label: 'G', name: 'G3', hz: 196.0 },
  { lane: 4, label: 'B', name: 'B3', hz: 246.94 },
  { lane: 5, label: 'e', name: 'E4', hz: 329.63 },
] as const;

export interface FunnelOffer {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  cta: string;
  url: string;
}

export const FUNNEL_OFFERS: Record<'tuner' | 'chords' | 'campfire' | 'kit', FunnelOffer> = {
  tuner: {
    id: 'guitar_tuner',
    eyebrow: 'Sandy Music Lab · Free Tool',
    title: 'Free Online Guitar Tuner',
    description: 'Dial in all six strings in seconds right in your browser before your next run.',
    cta: 'Open Free Tuner ↗',
    url: 'https://sandymusiclab.com/tools/guitar-tuner/',
  },
  chords: {
    id: 'chord_chart_pack',
    eyebrow: 'Sandy Music Lab · Free PDF',
    title: 'Free 43-Chord Chart Pack',
    description: 'Printable open, barre, and songwriting chord voicings for daily practice.',
    cta: 'Get Free Pack ↗',
    url: 'https://sandymusiclab.com/free-downloads/',
  },
  campfire: {
    id: 'campfire_songbook',
    eyebrow: 'Sandy Music Lab · $7 Digital Book',
    title: 'Campfire Songbook',
    description: 'Easy-to-play acoustic arrangements with clear chord diagrams and strumming patterns.',
    cta: 'See Songbook ↗',
    url: 'https://payhip.com/b/tTLNu',
  },
  kit: {
    id: 'songwriting_kit',
    eyebrow: 'Sandy Music Lab · $29 Kit',
    title: 'Beginner Acoustic Guitar & Songwriting Kit',
    description: 'Step-by-step acoustic guitar lessons, chord frameworks, and songwriting templates.',
    cta: 'Explore the Kit ↗',
    url: 'https://payhip.com/b/DZgvL',
  },
};

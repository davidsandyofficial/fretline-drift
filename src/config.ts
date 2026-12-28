import type { SongId, SongTrack } from './types';

export const APP_CONFIG = {
  version: '1.2.0',
  title: 'Fretline Drift',
  brandName: 'Sandy Music Lab',
  brandUrl: 'https://sandymusiclab.com',
  canonicalUrl: 'https://sandymusiclab.com/tools/fretline-drift/',
  githubUrl: 'https://github.com/davidsandyofficial/fretline-drift',
  githubLabel: 'GitHub',
  xShareHashtags: 'FretlineDrift,SandyMusicLab,Guitar',
  runDurationSeconds: 60,
  laneCount: 6,
  laneLabels: ['E', 'A', 'D', 'G', 'B', 'e'] as const,
  colorblindLaneSymbols: ['◆', '◆', '◆', '■', '■', '■'] as const,
} as const;

export const SONG_TRACKS: Record<SongId, SongTrack> = {
  floor: {
    id: 'floor',
    title: 'Floor',
    artist: 'David Sandy',
    audioUrl: './audio/floor.mp3',
    spotifyUrl: 'https://open.spotify.com/track/75ThIEuNKcLA3TF0YJ8Bz9',
    bpm: 126,
    firstBeatOffset: 0.11,
    defaultKey: 'E',
    defaultMode: 'Minor',
    durationSec: 238.63,
  },
  threadbare: {
    id: 'threadbare',
    title: 'Threadbare',
    artist: 'David Sandy',
    audioUrl: './audio/threadbare.mp3',
    spotifyUrl: 'https://open.spotify.com/track/2sxEhbQokpFQvGA77t1t6i',
    bpm: 101,
    firstBeatOffset: 0.018,
    defaultKey: 'D',
    defaultMode: 'Major',
    durationSec: 181.89,
  },
  refuge: {
    id: 'refuge',
    title: 'You Are My Refuge',
    artist: 'David Sandy',
    audioUrl: './audio/you-are-my-refuge.mp3',
    spotifyUrl: 'https://open.spotify.com/track/4daQnnYLtyO9ID2BMZQJW7',
    bpm: 75,
    firstBeatOffset: 0.12,
    defaultKey: 'G',
    defaultMode: 'Major',
    durationSec: 284.97,
  },
  synth: {
    id: 'synth',
    title: 'Synth Jam',
    artist: 'Procedural Web Audio',
    audioUrl: null,
    spotifyUrl: null,
    bpm: 118,
    firstBeatOffset: 0,
    defaultKey: 'D',
    defaultMode: 'Major',
    durationSec: 60,
  },
};

export const SONG_ORDER: SongId[] = ['floor', 'threadbare', 'refuge', 'synth'];

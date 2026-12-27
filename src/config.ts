/**
 * Central configuration for Fretline Drift.
 * Update GITHUB_URL to your exact repository URL once pushed.
 */
export const APP_CONFIG = {
  title: 'Fretline Drift',
  brandName: 'Sandy Music Lab',
  brandUrl: 'https://sandymusiclab.com',
  githubUrl: 'https://github.com/davidsandyofficial/fretline-drift',
  githubLabel: 'GitHub',
  xShareHashtags: 'FretlineDrift,SandyMusicLab,Guitar',
  runDurationSeconds: 60,
  laneCount: 6,
  laneLabels: ['E', 'A', 'D', 'G', 'B', 'e'] as const,
} as const;

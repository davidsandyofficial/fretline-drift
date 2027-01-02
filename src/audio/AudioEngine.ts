import { SONG_TRACKS } from '../config';
import type { MusicalKey, MusicalMode, SongId, SongSection } from '../types';

const KEY_TO_MIDI: Record<MusicalKey, number> = {
  C: 48, // C3
  D: 50,
  E: 52,
  F: 53,
  G: 55,
  A: 57,
};

const MODE_INTERVALS: Record<MusicalMode, number[]> = {
  Major: [0, 2, 4, 5, 7, 9, 11],
  Minor: [0, 2, 3, 5, 7, 8, 10],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
};

const PROGRESSIONS: Record<MusicalMode, number[]> = {
  Major: [0, 4, 5, 3], // I - V - vi - IV
  Minor: [0, 5, 2, 6], // i - VI - III - VII
  Dorian: [0, 3, 6, 3], // i - IV - VII - IV
};


const SONG_KEY_PROFILES: Record<Exclude<SongId, 'synth'>, { rootMidi: number; intervals: number[] }> = {
  // Floor: C Minor (detected via chroma correlation r=0.756) — C minor pentatonic
  floor: { rootMidi: 48, intervals: [0, 3, 5, 7, 10, 12] },
  // Threadbare: Ab Major (detected via chroma correlation r=0.798) — Ab major pentatonic
  threadbare: { rootMidi: 56, intervals: [0, 2, 4, 7, 9, 12] },
  // You Are My Refuge: D Major (detected via chroma correlation r=0.907) — D major pentatonic
  refuge: { rootMidi: 50, intervals: [0, 2, 4, 7, 9, 12] },
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * 100% procedural Web Audio API music engine.
 * Features:
 * - Shared cached white-noise buffer (zero per-hit allocation)
 * - Stereo string panning (-0.60 low E to +0.60 high e)
 * - 12ms pick transient + acoustic body resonance (110Hz / 240Hz)
 * - 2nd-harmonic shimmer at combo >= 12 or Overdrive
 * - Procedural 1.6s stereo ConvolverNode reverb bus (wet ~0.20)
 * - Gentle 32Hz high-pass before master compressor
 * - Section-aware groove dynamics + riser/dodge/milestone cues
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayFilter: BiquadFilterNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private key: MusicalKey = 'D';
  private mode: MusicalMode = 'Major';
  private bpm = 118;
  private chordIndex = 0;
  private laneCount = 6;

  // Real MP3 track playback state (synced to AudioContext.currentTime)
  private songBuffers = new Map<SongId, AudioBuffer>();
  private songLoading = new Map<SongId, Promise<AudioBuffer | null>>();
  private trackSource: AudioBufferSourceNode | null = null;
  private trackFilter: BiquadFilterNode | null = null;
  private trackGain: GainNode | null = null;
  private activeSongId: SongId = 'floor';
  private trackOffset = 0;
  private trackStartCtxTime = 0;
  private trackPlaying = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // Shared white-noise buffer (0.2s) reused for hi-hats & pick transients
      const noiseLen = Math.floor(this.ctx.sampleRate * 0.2);
      this.noiseBuffer = this.ctx.createBuffer(1, noiseLen, this.ctx.sampleRate);
      const nd = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) {
        nd[i] = Math.random() * 2 - 1;
      }

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;

      this.trackFilter = this.ctx.createBiquadFilter();
      this.trackFilter.type = 'lowpass';
      this.trackFilter.frequency.value = 20000;
      this.trackFilter.Q.value = 0.7;

      this.trackGain = this.ctx.createGain();
      this.trackGain.gain.value = 1.0;

      this.trackFilter.connect(this.trackGain);
      this.trackGain.connect(this.masterGain);

      // Gentle 32Hz high-pass to keep sub rumble clean on phones & monitors
      const subHP = this.ctx.createBiquadFilter();
      subHP.type = 'highpass';
      subHP.frequency.value = 32;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.14;

      // Ambient dotted-eighth delay bus
      this.delayNode = this.ctx.createDelay(1.0);
      this.delayNode.delayTime.value = this.getDottedEighth();

      this.delayFeedback = this.ctx.createGain();
      this.delayFeedback.gain.value = 0.34;

      this.delayFilter = this.ctx.createBiquadFilter();
      this.delayFilter.type = 'lowpass';
      this.delayFilter.frequency.value = 2100;

      this.delayNode.connect(this.delayFilter);
      this.delayFilter.connect(this.delayFeedback);
      this.delayFeedback.connect(this.delayNode);
      this.delayFilter.connect(this.masterGain);

      // Procedural 1.6s stereo impulse-response reverb bus
      const irLen = Math.floor(this.ctx.sampleRate * 1.6);
      const irBuf = this.ctx.createBuffer(2, irLen, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = irBuf.getChannelData(ch);
        for (let i = 0; i < irLen; i++) {
          const t = i / irLen;
          const decay = Math.pow(1 - t, 2.75);
          d[i] = (Math.random() * 2 - 1) * decay;
        }
      }
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = irBuf;
      this.reverbGain = this.ctx.createGain();
      this.reverbGain.gain.value = 0.2;
      this.reverbNode.connect(this.reverbGain);
      this.reverbGain.connect(this.masterGain);

      this.masterGain.connect(subHP);
      subHP.connect(comp);
      comp.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public suspend(): void {
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend();
    }
  }

  public resume(): void {
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) {
      void this.ctx.resume();
    }
  }

  public setSettings(key: MusicalKey, mode: MusicalMode, bpm: number): void {
    this.key = key;
    this.mode = mode;
    this.bpm = bpm;
    if (this.delayNode && this.ctx) {
      this.delayNode.delayTime.setTargetAtTime(this.getDottedEighth(), this.ctx.currentTime, 0.05);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public resetProgression(): void {
    this.chordIndex = 0;
  }

  public getCurrentTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  public getOutputLatency(): number {
    if (!this.ctx) return 0;
    const base = typeof this.ctx.baseLatency === 'number' ? this.ctx.baseLatency : 0;
    const out =
      typeof (this.ctx as unknown as { outputLatency?: number }).outputLatency === 'number'
        ? (this.ctx as unknown as { outputLatency: number }).outputLatency
        : 0;
    return Math.min(0.25, Math.max(0, base + out));
  }

  public hasSongLoaded(songId: SongId): boolean {
    if (songId === 'synth') return true;
    return this.songBuffers.has(songId);
  }

  public async preloadSong(songId: SongId): Promise<boolean> {
    const track = SONG_TRACKS[songId];
    if (!track || !track.audioUrl) return true;
    if (this.songBuffers.has(songId)) return true;

    this.unlock();
    if (!this.ctx) return false;

    const existing = this.songLoading.get(songId);
    if (existing) {
      const buf = await existing;
      return Boolean(buf);
    }

    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(track.audioUrl!);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        if (!this.ctx) return null;
        const decoded = await this.ctx.decodeAudioData(arr);
        this.songBuffers.set(songId, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.songLoading.delete(songId);
      }
    })();

    this.songLoading.set(songId, promise);
    const buf = await promise;
    return Boolean(buf);
  }

  public startTrack(songId: SongId, offsetSec = 0): boolean {
    this.stopTrack();
    if (songId === 'synth' || !this.ctx || !this.trackGain || !this.trackFilter) return false;
    const buf = this.songBuffers.get(songId);
    if (!buf) return false;

    this.activeSongId = songId;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.trackFilter);

    const safeOffset = Math.max(0, Math.min(buf.duration - 0.1, offsetSec));
    const startAt = this.ctx.currentTime;
    this.trackFilter.frequency.cancelScheduledValues(startAt);
    this.trackFilter.frequency.setValueAtTime(20000, startAt);
    this.trackGain.gain.cancelScheduledValues(startAt);
    this.trackGain.gain.setValueAtTime(1.0, startAt);
    src.start(startAt, safeOffset);

    this.trackSource = src;
    this.trackOffset = safeOffset;
    this.trackStartCtxTime = startAt - safeOffset;
    this.trackPlaying = true;
    src.onended = () => {
      if (this.trackSource === src) {
        this.trackPlaying = false;
        this.trackSource = null;
      }
    };
    return true;
  }

  public pauseTrack(): void {
    if (!this.trackPlaying || !this.ctx) return;
    this.trackOffset = Math.max(0, this.ctx.currentTime - this.trackStartCtxTime);
    if (this.trackSource) {
      try {
        this.trackSource.onended = null;
        this.trackSource.stop();
        this.trackSource.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this.trackSource = null;
    }
    this.trackPlaying = false;
  }

  public resumeTrack(songId: SongId): boolean {
    if (songId === 'synth') return false;
    return this.startTrack(songId, this.trackOffset);
  }

  public stopTrack(): void {
    if (this.trackSource) {
      try {
        this.trackSource.onended = null;
        this.trackSource.stop();
        this.trackSource.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this.trackSource = null;
    }
    this.trackOffset = 0;
    this.trackPlaying = false;
  }

  public isTrackPlaying(): boolean {
    return this.trackPlaying;
  }

  public getTrackTime(): number {
    if (!this.ctx) return this.trackOffset;
    if (this.trackPlaying) {
      return Math.max(0, this.ctx.currentTime - this.trackStartCtxTime);
    }
    return this.trackOffset;
  }

  public playCalibrationClick(when?: number): number {
    this.unlock();
    if (!this.ctx || !this.masterGain) return 0;
    const t = when ?? this.ctx.currentTime + 0.01;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1040, t);
    osc.frequency.exponentialRampToValueAtTime(520, t + 0.045);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(this.muted ? 0 : 0.42, t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.07);
    return t;
  }

  private getDottedEighth(): number {
    return Math.min(0.75, (60 / this.bpm) * 0.75);
  }

  private getScaleMidi(degree: number, octaveOffset = 0): number {
    const root = KEY_TO_MIDI[this.key];
    const intervals = MODE_INTERVALS[this.mode];
    const len = intervals.length;
    const wrapped = ((degree % len) + len) % len;
    const oct = Math.floor(degree / len) + octaveOffset;
    return root + intervals[wrapped] + oct * 12;
  }

  public getCurrentChordRootDegree(): number {
    const prog = PROGRESSIONS[this.mode];
    return prog[this.chordIndex % prog.length];
  }

  public setLaneCount(count: number): void {
    this.laneCount = count === 4 ? 4 : 6;
  }

  private makePan(lane: number): StereoPannerNode | null {
    if (!this.ctx || typeof this.ctx.createStereoPanner !== 'function') return null;
    const pan = this.ctx.createStereoPanner();
    const maxIdx = Math.max(1, this.laneCount - 1);
    const spread = this.laneCount === 4 ? 0.55 : 0.6;
    const norm = Math.max(0, Math.min(maxIdx, lane)) / maxIdx;
    pan.pan.value = -spread + norm * (spread * 2);
    return pan;
  }

  public triggerBeat(beatIndex: number, overdrive: boolean, section: SongSection = 'VERSE', combo = 0): void {
    if (!this.ctx) return;
    this.triggerBeatAt(this.ctx.currentTime, beatIndex, overdrive, section, combo);
  }

  public triggerBeatAt(
    when: number,
    beatIndex: number,
    overdrive: boolean,
    section: SongSection = 'VERSE',
    combo = 0
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = Math.max(this.ctx.currentTime, when);
    const beatInBar = beatIndex % 4;
    const isBreakdown = section === 'BRIDGE';
    const isBig = section === 'CHORUS' || section === 'FINALE' || overdrive;

    // Adaptive vertical stem gates (drums+pad -> bass+hats -> rhythm chop -> lead)
    const layer1On = !isBreakdown && (combo >= 8 || section === 'CHORUS' || section === 'FINALE' || section === 'VERSE');
    const layer2On = !isBreakdown && (combo >= 18 || section === 'CHORUS' || section === 'FINALE');
    const layer3On = overdrive || section === 'FINALE' || (!isBreakdown && combo >= 28);

    // Layer 0: Pad + Kick (always on, breathing softly in INTRO & BRIDGE)
    if (beatInBar === 0) {
      this.chordIndex = Math.floor(beatIndex / 4);
      this.playPadChord(now, overdrive, section);
      this.playBassNote(now, this.getCurrentChordRootDegree(), isBreakdown ? 1.7 : 1.35, isBig);
    } else if (beatInBar === 2 && layer1On && section !== 'INTRO') {
      this.playBassNote(now, this.getCurrentChordRootDegree(), 0.9, isBig);
    }

    const kickAmp =
      section === 'INTRO' ? (beatInBar === 0 ? 0.34 : 0.20)
      : isBreakdown ? (beatInBar === 0 ? 0.38 : 0.18)
      : isBig ? (beatInBar === 0 ? 0.62 : 0.46)
      : (beatInBar === 0 ? 0.54 : 0.38);
    this.playKick(now, kickAmp);

    const eighthOffset = (60 / this.bpm) * 0.5;
    if (layer1On) {
      const hatAmp = section === 'INTRO' ? 0.032 : isBig ? 0.095 : 0.058;
      this.playSoftHat(now + eighthOffset, hatAmp);
      if (isBig || combo >= 16) {
        this.playSoftHat(now, hatAmp * 0.55);
      }
    }

    // Layer 2: Off-beat rhythm guitar chop
    if (layer2On && (beatInBar === 1 || beatInBar === 3)) {
      this.playRhythmChop(now + eighthOffset * 0.5, overdrive);
    }

    // Layer 3: Melodic lead accent in Overdrive / Finale / high streak
    if (layer3On && (beatInBar === 0 || beatInBar === 2)) {
      const leadDeg = this.getCurrentChordRootDegree() + (beatInBar === 0 ? 4 : 2);
      this.playLeadAccent(now, leadDeg, overdrive);
    }
  }

  private playRhythmChop(time: number, bright: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const rootDeg = this.getCurrentChordRootDegree();
    const notes = [0, 2, 4];
    for (const n of notes) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(midiToFreq(this.getScaleMidi(rootDeg + n, 0)), time);
      filter.type = 'bandpass';
      filter.frequency.value = bright ? 1650 : 1200;
      filter.Q.value = 1.6;
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(0.042, time + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      if (this.delayNode) gain.connect(this.delayNode);
      osc.start(time);
      osc.stop(time + 0.12);
    }
  }

  private playLeadAccent(time: number, degree: number, overdrive: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const freq = midiToFreq(this.getScaleMidi(degree, 1));
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(overdrive ? 3600 : 2400, time);
    filter.frequency.exponentialRampToValueAtTime(800, time + 0.36);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(overdrive ? 0.11 : 0.075, time + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.38);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    if (this.reverbNode) gain.connect(this.reverbNode);
    osc.start(time);
    osc.stop(time + 0.4);
  }

  /**
   * Interactive song-synced hit accent for real songs:
   * snaps the track mix to 100% crisp full-bandwidth clarity (20 kHz, 1.0x gain)
   * and layers a song-key-matched pentatonic guitar pluck + harmonic accent.
   */
  public accentTrackHit(lane: number, isPerfect: boolean, overdrive: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    if (this.trackFilter && this.trackPlaying) {
      this.trackFilter.frequency.cancelScheduledValues(now);
      this.trackFilter.frequency.setValueAtTime(Math.max(950, this.trackFilter.frequency.value), now);
      this.trackFilter.frequency.exponentialRampToValueAtTime(20000, now + 0.018);
    }
    if (this.trackGain && this.trackPlaying) {
      const base = 1.0;
      const peak = isPerfect ? 1.06 : 1.02;
      this.trackGain.gain.cancelScheduledValues(now);
      this.trackGain.gain.setValueAtTime(Math.max(0.58, this.trackGain.gain.value), now);
      this.trackGain.gain.linearRampToValueAtTime(peak, now + 0.014);
      this.trackGain.gain.setTargetAtTime(base, now + 0.045, 0.055);
    }

    // Key-matched guitar pluck + harmonic shimmer layered cleanly over the recording
    const idx = Math.max(0, Math.min(5, lane));
    let midi: number;
    if (this.activeSongId !== 'synth') {
      const prof = SONG_KEY_PROFILES[this.activeSongId];
      midi = prof.rootMidi + prof.intervals[idx] + (isPerfect ? 12 : 0);
    } else {
      const laneIntervals = [0, 2, 4, 5, 7, 9];
      midi = this.getScaleMidi(laneIntervals[idx], isPerfect ? 1 : 0);
    }
    const freq = midiToFreq(midi);

    const pluckFilter = this.ctx.createBiquadFilter();
    pluckFilter.type = 'lowpass';
    pluckFilter.frequency.setValueAtTime(isPerfect || overdrive ? 4600 : 3200, now);
    pluckFilter.frequency.exponentialRampToValueAtTime(1100, now + 0.22);

    const pluckGain = this.ctx.createGain();
    pluckGain.gain.setValueAtTime(0.001, now);
    pluckGain.gain.linearRampToValueAtTime(isPerfect || overdrive ? 0.135 : 0.095, now + 0.005);
    pluckGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.connect(pluckFilter);

    // Subtle 2nd harmonic string shimmer
    const harmOsc = this.ctx.createOscillator();
    const harmGain = this.ctx.createGain();
    harmOsc.type = 'sine';
    harmOsc.frequency.setValueAtTime(freq * 2, now);
    harmGain.gain.setValueAtTime(isPerfect || overdrive ? 0.34 : 0.2, now);
    harmOsc.connect(harmGain);
    harmGain.connect(pluckFilter);

    // 8ms crisp pick transient
    if (this.noiseBuffer) {
      const pickSrc = this.ctx.createBufferSource();
      pickSrc.buffer = this.noiseBuffer;
      const pickBp = this.ctx.createBiquadFilter();
      pickBp.type = 'bandpass';
      pickBp.frequency.value = 3200;
      pickBp.Q.value = 1.4;
      const pickGain = this.ctx.createGain();
      pickGain.gain.setValueAtTime(0.075, now);
      pickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.01);
      pickSrc.connect(pickBp);
      pickBp.connect(pickGain);
      pickGain.connect(pluckGain);
      pickSrc.start(now);
      pickSrc.stop(now + 0.014);
    }

    pluckFilter.connect(pluckGain);
    const pan = this.makePan(idx);
    if (pan) {
      pluckGain.connect(pan);
      pan.connect(this.masterGain);
    } else {
      pluckGain.connect(this.masterGain);
    }

    osc.start(now);
    osc.stop(now + 0.25);
    harmOsc.start(now);
    harmOsc.stop(now + 0.25);
  }

  /**
   * Keeps the real song locked at full bright clarity while riding a hold rail,
   * with a soft key-matched harmonic shimmer tick.
   */
  public accentHoldTick(lane: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (this.trackFilter && this.trackPlaying && this.trackFilter.frequency.value < 19000) {
      this.trackFilter.frequency.cancelScheduledValues(now);
      this.trackFilter.frequency.setTargetAtTime(20000, now, 0.02);
    }
    if (this.trackGain && this.trackPlaying && this.trackGain.gain.value < 0.98) {
      this.trackGain.gain.cancelScheduledValues(now);
      this.trackGain.gain.setTargetAtTime(1.0, now, 0.02);
    }
    const idx = Math.max(0, Math.min(5, lane));
    let midi: number;
    if (this.activeSongId !== 'synth') {
      const prof = SONG_KEY_PROFILES[this.activeSongId];
      midi = prof.rootMidi + prof.intervals[idx] + 12;
    } else {
      midi = this.getScaleMidi(idx * 2, 1);
    }
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(midiToFreq(midi), now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.042, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    const pan = this.makePan(idx);
    if (pan) {
      gain.connect(pan);
      pan.connect(this.masterGain);
    } else {
      gain.connect(this.masterGain);
    }
    osc.start(now);
    osc.stop(now + 0.15);
  }

  /**
   * Interactive miss feedback:
   * noticeable brief low-pass muffle (~950 Hz) + ~0.58x gain dip + muted-string thud,
   * auto-recovering gently after ~0.85s if no note arrives, and snapping straight back
   * to full 20 kHz / 1.0x clarity the instant the player catches the next note.
   */
  public duckTrackMiss(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (this.trackFilter && this.trackPlaying) {
      this.trackFilter.frequency.cancelScheduledValues(now);
      this.trackFilter.frequency.setValueAtTime(Math.max(950, this.trackFilter.frequency.value), now);
      this.trackFilter.frequency.exponentialRampToValueAtTime(950, now + 0.02);
      this.trackFilter.frequency.setValueAtTime(950, now + 0.22);
      this.trackFilter.frequency.exponentialRampToValueAtTime(20000, now + 0.85);
    }
    if (this.trackGain && this.trackPlaying) {
      const base = 1.0;
      const ducked = 0.58;
      this.trackGain.gain.cancelScheduledValues(now);
      this.trackGain.gain.setValueAtTime(this.trackGain.gain.value, now);
      this.trackGain.gain.linearRampToValueAtTime(ducked, now + 0.02);
      this.trackGain.gain.setValueAtTime(ducked, now + 0.22);
      this.trackGain.gain.linearRampToValueAtTime(base, now + 0.85);
    }
    this.playMissThud();
  }

  private playKick(time: number, amp: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const jitter = 0.92 + Math.random() * 0.16;
    osc.frequency.setValueAtTime(128 * jitter, time);
    osc.frequency.exponentialRampToValueAtTime(42 * jitter, time + 0.13);

    gain.gain.setValueAtTime(amp, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.24);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.25);
  }

  private playSoftHat(time: number, amp: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6200 * (0.92 + Math.random() * 0.16);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.055);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(this.masterGain);
    src.start(time, 0, 0.06);
  }

  private playBassNote(time: number, rootDegree: number, dur: number, bright: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const freq = midiToFreq(this.getScaleMidi(rootDegree, -1));
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(bright ? 420 : 320, time);
    filter.frequency.exponentialRampToValueAtTime(135, time + dur);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(bright ? 0.30 : 0.25, time + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + dur + 0.04);
  }

  private playPadChord(time: number, overdrive: boolean, section: SongSection): void {
    if (!this.ctx || !this.masterGain) return;
    const rootDeg = this.getCurrentChordRootDegree();
    const barDur = (60 / this.bpm) * 4;
    const degrees = [rootDeg, rootDeg + 2, rootDeg + 4, rootDeg + 6];
    const open = overdrive || section === 'CHORUS' || section === 'FINALE';

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(open ? 1280 : 720, time);
    filter.frequency.linearRampToValueAtTime(open ? 1900 : 1020, time + barDur * 0.45);
    filter.frequency.linearRampToValueAtTime(520, time + barDur);

    const padGain = this.ctx.createGain();
    padGain.gain.setValueAtTime(0.001, time);
    padGain.gain.linearRampToValueAtTime(open ? 0.13 : 0.095, time + 0.35);
    padGain.gain.setValueAtTime(open ? 0.11 : 0.08, time + barDur * 0.72);
    padGain.gain.exponentialRampToValueAtTime(0.001, time + barDur + 0.25);

    filter.connect(padGain);
    padGain.connect(this.masterGain);
    if (this.delayNode) padGain.connect(this.delayNode);
    if (this.reverbNode) padGain.connect(this.reverbNode);

    degrees.forEach((deg, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(this.getScaleMidi(deg, 0)), time);
      osc.detune.setValueAtTime((idx - 1.5) * 6.5, time);
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + barDur + 0.3);
    });
  }

  /**
   * Stereo-panned plucked guitar note with 12ms pick transient,
   * dual body resonance peaks (110Hz/240Hz), and 2nd-harmonic shimmer at combo >= 12 / OD.
   */
  public playGuitarPluck(lane: number, combo: number, overdrive: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const rootDeg = this.getCurrentChordRootDegree();
    const laneIntervals = [0, 2, 4, 6, 7, 9];
    const deg = rootDeg + laneIntervals[Math.max(0, Math.min(5, lane))];
    const freq = midiToFreq(this.getScaleMidi(deg, lane >= 4 ? 1 : 0));

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, now);
    const shimmer = overdrive || combo >= 12;
    osc2.frequency.setValueAtTime(freq * (shimmer ? 2 : 1), now);
    osc2.detune.setValueAtTime(4.5, now);

    // Gentle acoustic guitar body resonance
    const body1 = this.ctx.createBiquadFilter();
    body1.type = 'peaking';
    body1.frequency.value = 110;
    body1.Q.value = 1.4;
    body1.gain.value = 3.2;

    const body2 = this.ctx.createBiquadFilter();
    body2.type = 'peaking';
    body2.frequency.value = 240;
    body2.Q.value = 1.8;
    body2.gain.value = 2.6;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const brightness = Math.min(4900, 1950 + combo * 45 + (overdrive ? 900 : 0));
    filter.frequency.setValueAtTime(brightness, now);
    filter.frequency.exponentialRampToValueAtTime(480, now + 0.56);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.64);

    const subGain = this.ctx.createGain();
    subGain.gain.value = shimmer ? 0.3 : 0.24;

    // 12ms filtered pick transient attack
    if (this.noiseBuffer) {
      const pick = this.ctx.createBufferSource();
      pick.buffer = this.noiseBuffer;
      const pickBp = this.ctx.createBiquadFilter();
      pickBp.type = 'bandpass';
      pickBp.frequency.value = 2400 + lane * 380;
      pickBp.Q.value = 1.8;
      const pickG = this.ctx.createGain();
      pickG.gain.setValueAtTime(0.11, now);
      pickG.gain.exponentialRampToValueAtTime(0.001, now + 0.012);
      pick.connect(pickBp);
      pickBp.connect(pickG);
      pickG.connect(filter);
      pick.start(now, 0, 0.014);
    }

    osc1.connect(body1);
    osc2.connect(subGain);
    subGain.connect(body1);
    body1.connect(body2);
    body2.connect(filter);
    filter.connect(gain);

    const pan = this.makePan(lane);
    if (pan) {
      gain.connect(pan);
      pan.connect(this.masterGain);
    } else {
      gain.connect(this.masterGain);
    }

    if (this.delayNode) {
      const send = this.ctx.createGain();
      send.gain.value = 0.42;
      gain.connect(send);
      send.connect(this.delayNode);
    }
    if (this.reverbNode) {
      gain.connect(this.reverbNode);
    }

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.68);
    osc2.stop(now + 0.68);
  }

  public playChordStrum(overdrive: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const rootDeg = this.getCurrentChordRootDegree();
    const voicing = [0, 2, 4, 7, 9, 11];

    voicing.forEach((offset, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + i * 0.022;
      const freq = midiToFreq(this.getScaleMidi(rootDeg + offset, 0));

      const osc = this.ctx.createOscillator();
      osc.type = i < 3 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.setValueAtTime((i - 2.5) * 3.5, t);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(overdrive ? 3600 : 2500, t);
      filter.frequency.exponentialRampToValueAtTime(520, t + 1.05);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(overdrive ? 0.14 : 0.10, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.15);

      osc.connect(filter);
      filter.connect(gain);

      const pan = this.makePan(i);
      if (pan) {
        gain.connect(pan);
        pan.connect(this.masterGain);
      } else {
        gain.connect(this.masterGain);
      }
      if (this.delayNode) {
        const send = this.ctx.createGain();
        send.gain.value = 0.48;
        gain.connect(send);
        send.connect(this.delayNode);
      }
      if (this.reverbNode) gain.connect(this.reverbNode);

      osc.start(t);
      osc.stop(t + 1.2);
    });
  }

  public playSectionRiser(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const rootDeg = this.getCurrentChordRootDegree();
    [0, 4, 7].forEach((offset, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + i * 0.065;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(midiToFreq(this.getScaleMidi(rootDeg + offset, 1)), t);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.085, t + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      osc.connect(gain);
      gain.connect(this.masterGain);
      if (this.reverbNode) gain.connect(this.reverbNode);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  public playCloseDodgeZing(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1760, now + 0.14);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playMilestoneChime(tier: 1 | 2): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const rootDeg = this.getCurrentChordRootDegree();
    const intervals = tier === 1 ? [0, 4] : [0, 4, 7, 11];
    intervals.forEach((off, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(this.getScaleMidi(rootDeg + off, 1)), t);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(gain);
      gain.connect(this.masterGain);
      if (this.reverbNode) gain.connect(this.reverbNode);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  public playMissThud(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    const jitter = 0.92 + Math.random() * 0.16;
    osc.frequency.setValueAtTime(118 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(52 * jitter, now + 0.18);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 310;

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playFretBuzz(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const jitter = 0.92 + Math.random() * 0.16;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc2.type = 'square';
    osc.frequency.setValueAtTime(92 * jitter, now);
    osc2.frequency.setValueAtTime(97 * jitter, now);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 620;
    bp.Q.value = 3.2;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(bp);
    osc2.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.17);
    osc2.stop(now + 0.17);
  }

  public playSustainShimmer(lane: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const rootDeg = this.getCurrentChordRootDegree();
    const laneIntervals = [0, 2, 4, 6, 7, 9];
    const freq = midiToFreq(
      this.getScaleMidi(rootDeg + laneIntervals[Math.max(0, Math.min(5, lane))], 1)
    );
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.masterGain);
    if (this.delayNode) gain.connect(this.delayNode);
    if (this.reverbNode) gain.connect(this.reverbNode);
    osc.start(now);
    osc.stop(now + 0.23);
  }
}

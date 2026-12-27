import type { BpmTier, MusicalKey, MusicalMode } from '../types';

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

// Classic atmospheric 4-bar chord progressions (0-indexed scale degrees)
const PROGRESSIONS: Record<MusicalMode, number[]> = {
  Major: [0, 4, 5, 3], // I - V - vi - IV
  Minor: [0, 5, 2, 6], // i - VI - III - VII
  Dorian: [0, 3, 6, 3], // i - IV - VII - IV
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * 100% procedural Web Audio API music engine.
 * Generates warm ambient worship/indie pads, kick/hat pulses,
 * plucked guitar-like arpeggio notes, chord swells, and miss cues live.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayFilter: BiquadFilterNode | null = null;
  private muted = false;
  private key: MusicalKey = 'D';
  private mode: MusicalMode = 'Major';
  private bpm: BpmTier = 118;
  private chordIndex = 0;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;

      // Soft master limiter/compressor for clean, punchy mix
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.14;

      // Ambient dotted-eighth delay bus for worship/indie guitar shimmer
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

      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setSettings(key: MusicalKey, mode: MusicalMode, bpm: BpmTier): void {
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

  /**
   * Called on each musical beat from the game clock.
   * Plays kick, ambient off-beat hi-hat, warm bass pulse, and pad swell on bar downbeats.
   */
  public triggerBeat(beatIndex: number, overdrive: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const beatInBar = beatIndex % 4;

    if (beatInBar === 0) {
      this.chordIndex = Math.floor(beatIndex / 4);
      this.playPadChord(now, overdrive);
      this.playBassNote(now, this.getCurrentChordRootDegree(), 1.35);
    } else if (beatInBar === 2) {
      this.playBassNote(now, this.getCurrentChordRootDegree(), 0.9);
    }

    // Tight punchy kick on every beat (classic driving pulse)
    this.playKick(now, beatInBar === 0 ? 0.56 : 0.40);

    // Soft rhythmic pulse hat on off-beats
    const eighthOffset = (60 / this.bpm) * 0.5;
    this.playSoftHat(now + eighthOffset, overdrive ? 0.085 : 0.055);
  }

  private playKick(time: number, amp: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const jitter = 0.92 + Math.random() * 0.16; // +/-8% natural pitch variation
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
    if (!this.ctx || !this.masterGain) return;
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.05);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.28));
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6200 * (0.92 + Math.random() * 0.16);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.055);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(this.masterGain);
    src.start(time);
  }

  private playBassNote(time: number, rootDegree: number, dur: number): void {
    if (!this.ctx || !this.masterGain) return;
    const freq = midiToFreq(this.getScaleMidi(rootDegree, -1));
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, time);
    filter.frequency.exponentialRampToValueAtTime(140, time + dur);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.28, time + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + dur + 0.04);
  }

  private playPadChord(time: number, overdrive: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const rootDeg = this.getCurrentChordRootDegree();
    const barDur = (60 / this.bpm) * 4;
    const degrees = [rootDeg, rootDeg + 2, rootDeg + 4, rootDeg + 6]; // Warm 7th voicing

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(overdrive ? 1250 : 720, time);
    filter.frequency.linearRampToValueAtTime(overdrive ? 1850 : 1020, time + barDur * 0.45);
    filter.frequency.linearRampToValueAtTime(520, time + barDur);

    const padGain = this.ctx.createGain();
    padGain.gain.setValueAtTime(0.001, time);
    padGain.gain.linearRampToValueAtTime(overdrive ? 0.14 : 0.10, time + 0.35);
    padGain.gain.setValueAtTime(overdrive ? 0.12 : 0.085, time + barDur * 0.72);
    padGain.gain.exponentialRampToValueAtTime(0.001, time + barDur + 0.25);

    filter.connect(padGain);
    padGain.connect(this.masterGain);
    if (this.delayNode) {
      padGain.connect(this.delayNode);
    }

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
   * Warm plucked guitar-like harmonic note when catching a gem on string lane 0..5.
   */
  public playGuitarPluck(lane: number, combo: number, overdrive: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const rootDeg = this.getCurrentChordRootDegree();
    // Map 6 strings across chord tones & upper extensions for pleasing melodies
    const laneIntervals = [0, 2, 4, 6, 7, 9];
    const deg = rootDeg + laneIntervals[Math.max(0, Math.min(5, lane))];
    const freq = midiToFreq(this.getScaleMidi(deg, lane >= 4 ? 1 : 0));

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * (overdrive ? 2 : 1), now);
    osc2.detune.setValueAtTime(4.5, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const brightness = Math.min(4800, 1900 + combo * 45 + (overdrive ? 900 : 0));
    filter.frequency.setValueAtTime(brightness, now);
    filter.frequency.exponentialRampToValueAtTime(480, now + 0.55);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.25;

    osc1.connect(filter);
    osc2.connect(subGain);
    subGain.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    if (this.delayNode) {
      const send = this.ctx.createGain();
      send.gain.value = 0.42;
      gain.connect(send);
      send.connect(this.delayNode);
    }

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.66);
    osc2.stop(now + 0.66);
  }

  /**
   * Lush strummed guitar chord swell for Chord Gates or Spacebar Overdrive Pulse.
   */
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
      gain.connect(this.masterGain);
      if (this.delayNode) {
        const send = this.ctx.createGain();
        send.gain.value = 0.5;
        gain.connect(send);
        send.connect(this.delayNode);
      }

      osc.start(t);
      osc.stop(t + 1.2);
    });
  }

  /**
   * Short muted percussive thud for misses or obstacle hits.
   */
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
}

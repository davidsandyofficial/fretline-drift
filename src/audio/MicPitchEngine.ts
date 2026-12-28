import { OPEN_GUITAR_STRINGS } from '../config';
import type { MicReading } from '../types';

export type MicStartResult =
  | { ok: true; engine: 'worklet' | 'analyser' }
  | { ok: false; reason: 'unavailable' | 'denied' | 'error'; message: string };

export interface MicPitchCallbacks {
  onReading?: (reading: MicReading) => void;
  onPluck?: (lane: number, reading: MicReading) => void;
  onSustainChange?: (lane: number | null) => void;
}

const MATCH_CENTS_LIMIT = 52;
const HARMONIC_CENTS_LIMIT = 44;
const PER_LANE_REFRACTORY_MS = 105;
const GLOBAL_REFRACTORY_MS = 55;
const SUSTAIN_HOLD_GRACE_MS = 220;

export function matchOpenGuitarString(freq: number): { lane: number; cents: number; label: string } | null {
  if (!Number.isFinite(freq) || freq < 68 || freq > 720) return null;

  // 1) Direct fundamental match against all 6 open strings (E2..E4)
  let bestLane = -1;
  let bestCents = Infinity;
  for (let i = 0; i < OPEN_GUITAR_STRINGS.length; i++) {
    const target = OPEN_GUITAR_STRINGS[i].hz;
    const cents = 1200 * Math.log2(freq / target);
    if (Math.abs(cents) < Math.abs(bestCents)) {
      bestCents = cents;
      bestLane = i;
    }
  }
  if (bestLane >= 0 && Math.abs(bestCents) <= MATCH_CENTS_LIMIT) {
    return {
      lane: bestLane,
      cents: Math.round(bestCents),
      label: OPEN_GUITAR_STRINGS[bestLane].name,
    };
  }

  // 2) Harmonic sanity check: low strings (E2, A2, D3) often show a strong 2nd harmonic
  const halfFreq = freq * 0.5;
  let bestHarmLane = -1;
  let bestHarmCents = Infinity;
  for (let i = 0; i < 3; i++) {
    const target = OPEN_GUITAR_STRINGS[i].hz;
    const cents = 1200 * Math.log2(halfFreq / target);
    if (Math.abs(cents) < Math.abs(bestHarmCents)) {
      bestHarmCents = cents;
      bestHarmLane = i;
    }
  }
  if (bestHarmLane >= 0 && Math.abs(bestHarmCents) <= HARMONIC_CENTS_LIMIT) {
    return {
      lane: bestHarmLane,
      cents: Math.round(bestHarmCents),
      label: OPEN_GUITAR_STRINGS[bestHarmLane].name,
    };
  }

  return null;
}

/** Pure-JS MPM/NSDF pitch detector used for the AnalyserNode fallback. */
function detectPitchMPM(buf: Float32Array, sampleRate: number): { freq: number; clarity: number; rms: number } {
  const N = buf.length;
  let sumSq = 0;
  for (let i = 0; i < N; i++) {
    sumSq += buf[i] * buf[i];
  }
  const rms = Math.sqrt(sumSq / N);
  if (rms < 0.009) return { freq: 0, clarity: 0, rms };

  const minLag = Math.max(16, Math.floor(sampleRate / 720));
  const maxLag = Math.min(Math.floor(N / 2) - 1, Math.ceil(sampleRate / 68));
  const nsdf = new Float32Array(maxLag + 1);

  let foundNeg = false;
  let firstZeroCross = minLag;

  for (let tau = minLag; tau <= maxLag; tau++) {
    let acf = 0;
    let m = 0;
    const limit = N - tau;
    for (let j = 0; j < limit; j++) {
      const a = buf[j];
      const b = buf[j + tau];
      acf += a * b;
      m += a * a + b * b;
    }
    const val = m > 1e-9 ? (2 * acf) / m : 0;
    nsdf[tau] = val;
    if (!foundNeg && val <= 0) {
      foundNeg = true;
    } else if (foundNeg && firstZeroCross === minLag && val > 0) {
      firstZeroCross = tau;
    }
  }

  let maxPeak = 0;
  const peaks: Array<[number, number]> = [];
  let inPos = false;
  let curTau = 0;
  let curVal = 0;

  for (let tau = Math.max(minLag + 1, firstZeroCross); tau < maxLag; tau++) {
    const v = nsdf[tau];
    if (v > 0) {
      if (!inPos) {
        inPos = true;
        curTau = tau;
        curVal = v;
      } else if (v > curVal) {
        curTau = tau;
        curVal = v;
      }
    } else if (inPos) {
      inPos = false;
      peaks.push([curTau, curVal]);
      if (curVal > maxPeak) maxPeak = curVal;
    }
  }
  if (inPos) {
    peaks.push([curTau, curVal]);
    if (curVal > maxPeak) maxPeak = curVal;
  }

  const threshold = maxPeak * 0.82;
  let bestTau = 0;
  let bestVal = 0;
  for (const [tau, val] of peaks) {
    if (val >= threshold) {
      bestTau = tau;
      bestVal = val;
      break;
    }
  }

  if (bestTau <= minLag || bestTau >= maxLag || bestVal < 0.58) {
    return { freq: 0, clarity: bestVal, rms };
  }

  const y0 = nsdf[bestTau - 1];
  const y1 = nsdf[bestTau];
  const y2 = nsdf[bestTau + 1];
  const denom = 2 * (y0 - 2 * y1 + y2);
  const shift = Math.abs(denom) > 1e-9 ? (y0 - y2) / denom : 0;
  const refinedTau = bestTau + Math.max(-0.5, Math.min(0.5, shift));
  return { freq: sampleRate / refinedTau, clarity: bestVal, rms };
}

export class MicPitchEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBuf: Float32Array<ArrayBuffer> | null = null;
  private fallbackRaf = 0;
  private active = false;
  private callbacks: MicPitchCallbacks = {};

  private smoothedRms = 0.005;
  private lastGlobalPluckMs = 0;
  private lastLanePluckMs = [0, 0, 0, 0, 0, 0];
  private currentSustainLane: number | null = null;
  private lastRingMs = 0;
  private lastMatchedLane: number | null = null;

  public setCallbacks(callbacks: MicPitchCallbacks): void {
    this.callbacks = callbacks;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getCurrentSustainLane(): number | null {
    if (!this.active || this.currentSustainLane === null) return null;
    if (performance.now() - this.lastRingMs > SUSTAIN_HOLD_GRACE_MS) {
      return null;
    }
    return this.currentSustainLane;
  }

  public async start(): Promise<MicStartResult> {
    if (this.active) {
      return { ok: true, engine: this.workletNode ? 'worklet' : 'analyser' };
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'Microphone API is unavailable in this browser — switched back to Slide mode.',
      };
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        return {
          ok: false,
          reason: 'denied',
          message: 'Microphone permission was denied — switched back to Slide mode.',
        };
      }
      return {
        ok: false,
        reason: 'unavailable',
        message: 'No microphone detected — switched back to Slide mode.',
      };
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      stream.getTracks().forEach((t) => t.stop());
      return {
        ok: false,
        reason: 'unavailable',
        message: 'Web Audio is unavailable — switched back to Slide mode.',
      };
    }

    try {
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const source = ctx.createMediaStreamSource(stream);
      this.ctx = ctx;
      this.stream = stream;
      this.source = source;
      this.active = true;

      // Prefer AudioWorklet (off-main-thread MPM); fall back cleanly to AnalyserNode
      if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function') {
        try {
          await ctx.audioWorklet.addModule('./pitch-worklet.js');
          const workletNode = new AudioWorkletNode(ctx, 'guitar-pitch-processor');
          workletNode.port.onmessage = (ev: MessageEvent<{ freq: number; clarity: number; rms: number; onset: boolean }>) => {
            if (!this.active) return;
            const d = ev.data;
            this.handleFrame(d.freq, d.clarity, d.rms, d.onset);
          };
          source.connect(workletNode);
          this.workletNode = workletNode;
          return { ok: true, engine: 'worklet' };
        } catch {
          // Fall through to AnalyserNode fallback
        }
      }

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      source.connect(analyser);
      this.analyser = analyser;
      this.analyserBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.runAnalyserLoop();
      return { ok: true, engine: 'analyser' };
    } catch {
      this.stop();
      return {
        ok: false,
        reason: 'error',
        message: 'Could not initialize microphone audio — switched back to Slide mode.',
      };
    }
  }

  private runAnalyserLoop = (): void => {
    if (!this.active || !this.analyser || !this.analyserBuf || !this.ctx) return;
    this.analyser.getFloatTimeDomainData(this.analyserBuf);
    const { freq, clarity, rms } = detectPitchMPM(this.analyserBuf, this.ctx.sampleRate);
    const onset = rms > 0.015 && rms > this.smoothedRms * 1.65 + 0.004;
    this.smoothedRms = this.smoothedRms * 0.86 + rms * 0.14;
    this.handleFrame(freq, clarity, rms, onset);
    this.fallbackRaf = requestAnimationFrame(this.runAnalyserLoop);
  };

  private handleFrame(freq: number, clarity: number, rms: number, onset: boolean): void {
    const now = performance.now();
    const matched = freq > 0 ? matchOpenGuitarString(freq) : null;

    const reading: MicReading = {
      freq: matched ? Math.round(freq * 10) / 10 : freq > 0 ? Math.round(freq * 10) / 10 : 0,
      cents: matched ? matched.cents : 0,
      lane: matched ? matched.lane : null,
      stringLabel: matched ? matched.label : '--',
      rms: Math.min(1, rms * 6.5),
      clarity,
    };

    this.callbacks.onReading?.(reading);

    if (matched) {
      this.lastRingMs = now;
      if (this.currentSustainLane !== matched.lane) {
        this.currentSustainLane = matched.lane;
        this.callbacks.onSustainChange?.(matched.lane);
      }

      const laneChanged = this.lastMatchedLane !== matched.lane;
      const shouldPluck =
        (onset || (laneChanged && rms > 0.016 && clarity >= 0.66)) &&
        now - this.lastGlobalPluckMs >= GLOBAL_REFRACTORY_MS &&
        now - this.lastLanePluckMs[matched.lane] >= PER_LANE_REFRACTORY_MS;

      if (shouldPluck) {
        this.lastGlobalPluckMs = now;
        this.lastLanePluckMs[matched.lane] = now;
        this.lastMatchedLane = matched.lane;
        this.callbacks.onPluck?.(matched.lane, reading);
      }
    } else if (this.currentSustainLane !== null && now - this.lastRingMs > SUSTAIN_HOLD_GRACE_MS) {
      this.currentSustainLane = null;
      this.lastMatchedLane = null;
      this.callbacks.onSustainChange?.(null);
    }
  }

  public stop(): void {
    this.active = false;
    if (this.fallbackRaf) {
      cancelAnimationFrame(this.fallbackRaf);
      this.fallbackRaf = 0;
    }
    try {
      this.workletNode?.port.close();
      this.workletNode?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    try {
      this.analyser?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.source?.disconnect();
    } catch {
      // Ignore
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
    }
    this.workletNode = null;
    this.analyser = null;
    this.analyserBuf = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;
    this.currentSustainLane = null;
    this.lastMatchedLane = null;
    this.callbacks.onSustainChange?.(null);
  }
}

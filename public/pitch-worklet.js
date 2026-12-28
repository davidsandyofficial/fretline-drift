// On-device McLeod Pitch Method (MPM / NSDF) + RMS onset detector for Real Guitar Mode.
// Zero audio leaves the browser.

class GuitarPitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 2048;
    this.hopSize = 512;
    this.ring = new Float32Array(this.bufferSize);
    this.ringPos = 0;
    this.samplesSinceAnalysis = 0;
    this.frame = new Float32Array(this.bufferSize);
    this.nsdf = new Float32Array(1024);
    this.smoothedRms = 0.005;
    this.lastOnsetFrames = 100;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }
    const ch = input[0];
    for (let i = 0; i < ch.length; i++) {
      this.ring[this.ringPos] = ch[i];
      this.ringPos = (this.ringPos + 1) % this.bufferSize;
    }
    this.samplesSinceAnalysis += ch.length;
    if (this.samplesSinceAnalysis >= this.hopSize) {
      this.samplesSinceAnalysis = 0;
      this.analyze();
    }
    return true;
  }

  analyze() {
    const N = this.bufferSize;
    // Unroll ring buffer into contiguous frame & compute RMS
    let sumSq = 0;
    for (let i = 0; i < N; i++) {
      const v = this.ring[(this.ringPos + i) % N];
      this.frame[i] = v;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / N);
    this.lastOnsetFrames++;

    const onset =
      rms > 0.015 &&
      rms > this.smoothedRms * 1.65 + 0.004 &&
      this.lastOnsetFrames >= 4;
    if (onset) {
      this.lastOnsetFrames = 0;
    }
    this.smoothedRms = this.smoothedRms * 0.86 + rms * 0.14;

    if (rms < 0.009) {
      this.port.postMessage({ freq: 0, clarity: 0, rms, onset: false });
      return;
    }

    const sr = sampleRate;
    const minLag = Math.max(16, Math.floor(sr / 720));
    const maxLag = Math.min(this.nsdf.length - 1, Math.min(Math.floor(N / 2), Math.ceil(sr / 68)));

    let maxPeak = 0;
    let firstZeroCross = minLag;
    let foundNeg = false;

    for (let tau = minLag; tau <= maxLag; tau++) {
      let acf = 0;
      let m = 0;
      const limit = N - tau;
      for (let j = 0; j < limit; j++) {
        const a = this.frame[j];
        const b = this.frame[j + tau];
        acf += a * b;
        m += a * a + b * b;
      }
      const val = m > 1e-9 ? (2 * acf) / m : 0;
      this.nsdf[tau] = val;
      if (!foundNeg && val <= 0) {
        foundNeg = true;
      } else if (foundNeg && firstZeroCross === minLag && val > 0) {
        firstZeroCross = tau;
      }
    }

    // Collect key maxima after first positive-going zero crossing
    let bestTau = 0;
    let bestVal = 0;
    const peaks = [];
    let inPos = false;
    let curMaxTau = 0;
    let curMaxVal = 0;

    for (let tau = Math.max(minLag + 1, firstZeroCross); tau < maxLag; tau++) {
      const v = this.nsdf[tau];
      if (v > 0) {
        if (!inPos) {
          inPos = true;
          curMaxTau = tau;
          curMaxVal = v;
        } else if (v > curMaxVal) {
          curMaxTau = tau;
          curMaxVal = v;
        }
      } else if (inPos) {
        inPos = false;
        peaks.push([curMaxTau, curMaxVal]);
        if (curMaxVal > maxPeak) maxPeak = curMaxVal;
      }
    }
    if (inPos) {
      peaks.push([curMaxTau, curMaxVal]);
      if (curMaxVal > maxPeak) maxPeak = curMaxVal;
    }

    const threshold = maxPeak * 0.82;
    for (let i = 0; i < peaks.length; i++) {
      if (peaks[i][1] >= threshold) {
        bestTau = peaks[i][0];
        bestVal = peaks[i][1];
        break;
      }
    }

    if (bestTau <= minLag || bestTau >= maxLag || bestVal < 0.58) {
      this.port.postMessage({ freq: 0, clarity: bestVal, rms, onset });
      return;
    }

    // Parabolic interpolation around bestTau
    const y0 = this.nsdf[bestTau - 1];
    const y1 = this.nsdf[bestTau];
    const y2 = this.nsdf[bestTau + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    const shift = Math.abs(denom) > 1e-9 ? (y0 - y2) / denom : 0;
    const refinedTau = bestTau + Math.max(-0.5, Math.min(0.5, shift));
    const freq = sr / refinedTau;

    this.port.postMessage({ freq, clarity: bestVal, rms, onset });
  }
}

registerProcessor('guitar-pitch-processor', GuitarPitchProcessor);

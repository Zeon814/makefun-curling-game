// Pebble & Granite — v3
// Procedural Web Audio sound engine for Pebble & Granite (zero external audio files).
// Synthesizes granite-on-pebbled-ice rumble, broom bristle swish, granite collision clacks, and chimes.

export class RinkAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.noiseBuffer = null;
    this.rumbleGain = null;
    this.rumbleFilter = null;
    this.sweepGain = null;
    this.sweepFilter = null;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      try {
        if (!AudioCtx) throw new Error('Audio unavailable');
        this.ctx = new AudioCtx();
        this._initContinuousChannels();
      } catch {
        this.ctx?.close?.()?.catch(() => {});
        this.ctx = null;
        this.enabled = false;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setEnabled(flag) {
    this.enabled = flag;
    if (flag) this.unlock();
    if (!flag && this.rumbleGain && this.sweepGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.rumbleGain.gain.setTargetAtTime(0, now, 0.04);
      this.sweepGain.gain.setTargetAtTime(0, now, 0.04);
    }
  }

  _createNoiseBuffer() {
    const sampleRate = this.ctx.sampleRate;
    const len = sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.06 * white) / 1.06;
      data[i] = last * 3.1;
    }
    return buf;
  }

  _initContinuousChannels() {
    this.noiseBuffer = this._createNoiseBuffer();

    // Granite pebble-ice rumble channel.
    const rumbleSrc = this.ctx.createBufferSource();
    rumbleSrc.buffer = this.noiseBuffer;
    rumbleSrc.loop = true;

    this.rumbleFilter = this.ctx.createBiquadFilter();
    this.rumbleFilter.type = 'bandpass';
    this.rumbleFilter.frequency.value = 135;
    this.rumbleFilter.Q.value = 1.4;

    this.rumbleGain = this.ctx.createGain();
    this.rumbleGain.gain.value = 0;

    rumbleSrc.connect(this.rumbleFilter);
    this.rumbleFilter.connect(this.rumbleGain);
    this.rumbleGain.connect(this.ctx.destination);
    rumbleSrc.start();

    // Sweeping bristle swish channel.
    const sweepSrc = this.ctx.createBufferSource();
    sweepSrc.buffer = this.noiseBuffer;
    sweepSrc.loop = true;

    this.sweepFilter = this.ctx.createBiquadFilter();
    this.sweepFilter.type = 'highpass';
    this.sweepFilter.frequency.value = 1450;

    this.sweepGain = this.ctx.createGain();
    this.sweepGain.gain.value = 0;

    sweepSrc.connect(this.sweepFilter);
    this.sweepFilter.connect(this.sweepGain);
    this.sweepGain.connect(this.ctx.destination);
    sweepSrc.start();
  }

  updateSlideAudio(maxStoneSpeed, sweepIntensity, timeSec) {
    if (!this.enabled || !this.ctx || !this.rumbleGain) return;
    const now = this.ctx.currentTime;
    const normSpd = Math.min(1, maxStoneSpeed / 520);
    this.rumbleGain.gain.setTargetAtTime(normSpd * 0.14, now, 0.05);
    this.rumbleFilter.frequency.setTargetAtTime(90 + normSpd * 180, now, 0.05);

    const pulse = 0.65 + 0.35 * Math.sin(timeSec * 32);
    this.sweepGain.gain.setTargetAtTime(sweepIntensity * 0.11 * pulse, now, 0.03);
  }

  playRelease() {
    if (!this.enabled || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(160, now + 0.24);
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.26);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.28);
  }

  playUiTick(pitch = 680) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.72, now + 0.035);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.04);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playWarning() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [320, 240].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const start = now + idx * 0.11;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.09, start);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.14);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  }

  playGraniteHit(intensity = 0.7) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.15, Math.min(1, intensity));

    // 1. Crisp granite resonance (two slightly detuned high partials).
    const freqs = [1160, 1790, 2420];
    freqs.forEach((baseFreq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx === 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(baseFreq * (0.96 + Math.random() * 0.08), now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.56, now + 0.085);

      const amp = (idx === 2 ? 0.08 : 0.17) * clamped;
      gain.gain.setValueAtTime(amp, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.11);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    });

    // 2. Heavy granite body thump for high-weight takeouts.
    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(165, now);
    thump.frequency.exponentialRampToValueAtTime(58, now + 0.09);
    thumpGain.gain.setValueAtTime(0.18 * clamped, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.1);
    thump.connect(thumpGain);
    thumpGain.connect(this.ctx.destination);
    thump.start(now);
    thump.stop(now + 0.11);

    // 3. Brief sharp filtered noise crack at point of contact.
    if (this.noiseBuffer) {
      const crackSrc = this.ctx.createBufferSource();
      crackSrc.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'highpass';
      bp.frequency.value = 1800;
      const crackGain = this.ctx.createGain();
      crackGain.gain.setValueAtTime(0.14 * clamped, now);
      crackGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.04);
      crackSrc.connect(bp);
      bp.connect(crackGain);
      crackGain.connect(this.ctx.destination);
      crackSrc.start(now);
      crackSrc.stop(now + 0.045);
    }
  }

  playEndChime(scored) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const notes = scored ? [523.25, 659.25, 783.99] : [440, 392];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const start = now + idx * 0.09;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.42);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  }
}

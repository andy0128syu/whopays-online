// Web Audio API 派對合成音效引擎（零外部音檔依賴）
class SoundEngine {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, duration = 0.12, type = 'sine', gainVal = 0.12, delay = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click() {
    this.tone(540, 0.06, 'triangle', 0.09);
  }

  safe() {
    this.tone(523.25, 0.1, 'sine', 0.1, 0);
    this.tone(659.25, 0.14, 'sine', 0.11, 0.08);
  }

  tick() {
    this.tone(820, 0.035, 'square', 0.05);
  }

  boom() {
    this.tone(180, 0.28, 'sawtooth', 0.16, 0);
    this.tone(95, 0.42, 'sawtooth', 0.18, 0.08);
  }

  revealLoser() {
    this.tone(440, 0.12, 'triangle', 0.14, 0);
    this.tone(554.37, 0.12, 'triangle', 0.14, 0.11);
    this.tone(659.25, 0.14, 'triangle', 0.15, 0.22);
    this.tone(880, 0.35, 'triangle', 0.17, 0.34);
  }
}

export const sound = new SoundEngine();

/** 全部音效由程序合成：拨弦用 Karplus–Strong，爆炸与落地用噪声加低频。 */
const PENTA = [0, 2, 4, 7, 9];

class Audio {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private plucks = new Map<number, AudioBuffer>();
  private noise: AudioBuffer | null = null;
  muted = localStorage.getItem('ms.muted') === '1';

  /** 浏览器要求在用户手势里启动声音。 */
  unlock(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = this.muted ? 0 : 0.5;
      const limiter = this.ctx.createDynamicsCompressor();
      this.out.connect(limiter).connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, len);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  toggle(): void {
    this.muted = !this.muted;
    localStorage.setItem('ms.muted', this.muted ? '1' : '0');
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.02);
  }

  /** step 为五声音阶上的级数，0 = D4 */
  private pluck(step: number, vol: number, delay = 0): void {
    const { ctx, out } = this;
    if (!ctx || !out || this.muted) return;
    let buf = this.plucks.get(step);
    if (!buf) {
      const oct = Math.floor(step / 5), semi = PENTA[((step % 5) + 5) % 5]! + oct * 12;
      const f = 293.66 * 2 ** (semi / 12), sr = ctx.sampleRate, N = Math.round(sr / f), len = Math.floor(sr * 1.3);
      buf = ctx.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = i < N ? Math.random() * 2 - 1 : 0.4975 * (d[i - N]! + d[Math.max(0, i - N - 1)]!);
      this.plucks.set(step, buf);
    }
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; g.gain.value = vol;
    src.connect(g).connect(out);
    src.start(ctx.currentTime + delay);
  }

  private burst(freq: number, dur: number, vol: number, type: BiquadFilterType = 'lowpass'): void {
    const { ctx, out, noise } = this;
    if (!ctx || !out || !noise || this.muted) return;
    const t = ctx.currentTime, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noise; f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.15), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 0.3, dur);
  }

  private tone(from: number, to: number, dur: number, vol: number, type: OscillatorType = 'sine'): void {
    const { ctx, out } = this;
    if (!ctx || !out || this.muted) return;
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + dur);
  }

  open(count: number): void { this.burst(3800, 0.05, 0.16, 'bandpass'); if (count > 6) for (let k = 0; k < 4; k++) this.pluck(k + 3, 0.13, k * 0.05); }
  defuse(combo: number): void { const s = Math.min(combo, 12); this.pluck(s, 0.6); this.pluck(s + 2, 0.35, 0.06); }
  flag(on: boolean): void { this.tone(on ? 620 : 520, on ? 880 : 360, 0.07, 0.12, 'square'); }
  intercept(): void { this.pluck(10, 0.6); this.pluck(12, 0.5, 0.04); this.tone(2200, 1500, 0.5, 0.12, 'triangle'); }
  incoming(): void { this.tone(880, 520, 0.28, 0.09, 'triangle'); }
  land(): void { this.tone(120, 42, 0.35, 0.6); this.burst(700, 0.25, 0.35); }
  boom(): void { this.tone(160, 28, 0.7, 0.9); this.burst(2600, 0.75, 0.8); }
  misfire(): void { this.tone(190, 120, 0.22, 0.22, 'sawtooth'); }
  tick(): void { this.pluck(0, 0.5); }
  go(): void { [5, 7, 10].forEach((s, k) => this.pluck(s, 0.5, k * 0.05)); }
  rush(): void { [0, 5, 0, 5, 0, 5].forEach((s, k) => this.pluck(s, 0.45, k * 0.09)); }
  win(): void { [0, 2, 4, 5, 7, 9, 10, 12].forEach((s, k) => this.pluck(s, 0.5, k * 0.09)); }
  lose(): void { [5, 3, 1, 0].forEach((s, k) => this.pluck(s - 5, 0.5, k * 0.18)); }
}

export const audio = new Audio();

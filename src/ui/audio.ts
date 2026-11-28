import type { Fx, World } from '../sim';

/** Small synthesized effects. No assets, no music yet. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private last = new Map<string, number>();
  volume = 0.5;

  private ensure() {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.connect(this.ctx.destination);
      } catch { return null; }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    this.master!.gain.value = this.volume * 0.5;
    return this.ctx;
  }

  unlock() { this.ensure(); }

  private throttle(k: string, ms: number) {
    const now = performance.now();
    if ((this.last.get(k) ?? 0) + ms > now) return false;
    this.last.set(k, now);
    return true;
  }

  private noise(dur: number, freq: number, q: number, gain: number) {
    const c = this.ensure(); if (!c || this.volume <= 0) return;
    const len = Math.floor(c.sampleRate * dur);
    const b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const src = c.createBufferSource(); src.buffer = b;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(this.master!);
    src.start();
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, when = 0, slide = 0) {
    const c = this.ensure(); if (!c || this.volume <= 0) return;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = c.createGain();
    const t = c.currentTime + when;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t); o.stop(t + dur + 0.05);
  }

  play(w: World, fx: Fx[]) {
    if (this.volume <= 0) return;
    for (const e of fx) {
      if (e.t === 'cycleDone') {
        const b = w.buildings[e.building];
        if (!b) continue;
        if (b.kind === 'splitter' && this.throttle('split', 150)) this.noise(0.12, 900, 2, 0.6);
        if (b.kind === 'grinder' && this.throttle('grind', 200)) this.noise(0.35, 300, 0.8, 0.35);
        if (b.kind === 'press' && this.throttle('press', 200)) this.tone(90, 0.2, 'square', 0.15, 0, 0.6);
        if (b.kind === 'bench' && this.throttle('bench', 200)) { this.noise(0.05, 2000, 4, 0.4); this.noise(0.05, 2000, 4, 0.4); }
      }
      if (e.t === 'cycleStart') {
        const b = w.buildings[e.building];
        if ((b?.kind === 'sawmill' || b?.kind === 'gangsaw') && this.throttle('saw', 300)) this.tone(240, 0.7, 'sawtooth', 0.05, 0, 1.6);
      }
      if (e.t === 'sale' && this.throttle('sale', 200)) { this.tone(880, 0.18, 'sine', 0.2); this.tone(1320, 0.3, 'sine', 0.18, 0.08); }
      if (e.t === 'cash') { this.tone(660, 0.2, 'triangle', 0.25); this.tone(990, 0.2, 'triangle', 0.25, 0.1); this.tone(1320, 0.4, 'triangle', 0.25, 0.2); }
      if (e.t === 'truckArrive') this.tone(70, 0.6, 'sawtooth', 0.08, 0, 0.8);
      if (e.t === 'drop' && this.throttle('drop', 120)) this.noise(0.04, 500, 3, 0.25);
      if (e.t === 'chapter') { this.tone(523, 0.3, 'triangle', 0.2); this.tone(659, 0.3, 'triangle', 0.2, 0.15); this.tone(784, 0.5, 'triangle', 0.2, 0.3); }
    }
  }
}

/**
 * Gentle generative score: slow pad chords with sparse plucked melody, all synthesized.
 * Schedules a bar ahead; pauses with the game; volume separate from effects.
 */
export class Music {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private nextBar = 0;
  private bar = 0;
  volume = 0.35;
  playing = false;

  private ensure() {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
        this.out = this.ctx.createGain();
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass'; lp.frequency.value = 2400;
        this.out.connect(lp).connect(this.ctx.destination);
      } catch { return null; }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  unlock() { this.ensure(); }

  // D major-ish progression: I – vi – IV – V, voiced low and open
  private static CHORDS = [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61]];
  private static SCALE = [62, 64, 66, 69, 71, 74, 76, 78];
  private static hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

  /** Call every frame. */
  tick(active: boolean) {
    const c = this.ctx;
    if (!c || !this.out) return;
    const target = active ? this.volume * 0.22 : 0;
    this.out.gain.setTargetAtTime(target, c.currentTime, 0.6);
    if (!active || this.volume <= 0) { this.nextBar = 0; return; }
    const barLen = 4.8;
    if (this.nextBar < c.currentTime) this.nextBar = c.currentTime + 0.1;
    while (this.nextBar < c.currentTime + barLen) {
      this.scheduleBar(this.nextBar, barLen);
      this.nextBar += barLen;
      this.bar++;
    }
  }

  private scheduleBar(t: number, len: number) {
    const c = this.ctx!;
    const chord = Music.CHORDS[Math.floor(this.bar / 2) % Music.CHORDS.length];
    for (const m of chord) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = Music.hz(m);
      const o2 = c.createOscillator(); o2.type = 'triangle'; o2.frequency.value = Music.hz(m) * 1.003;
      const g = c.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.09, t + 1.2);
      g.gain.linearRampToValueAtTime(0.06, t + len - 0.8);
      g.gain.linearRampToValueAtTime(0, t + len + 0.6);
      o.connect(g); o2.connect(g); g.connect(this.out!);
      o.start(t); o2.start(t); o.stop(t + len + 0.7); o2.stop(t + len + 0.7);
    }
    // sparse plucks
    const n = 2 + ((this.bar * 7) % 3);
    for (let i = 0; i < n; i++) {
      if ((this.bar * 13 + i * 5) % 7 === 0) continue;
      const m = Music.SCALE[(this.bar * 3 + i * 5) % Music.SCALE.length];
      const at = t + (i * len) / n + 0.2;
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = Music.hz(m);
      const g = c.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.12, at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 1.6);
      o.connect(g).connect(this.out!);
      o.start(at); o.stop(at + 1.7);
    }
  }
}

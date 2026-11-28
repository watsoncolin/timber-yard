import { newSession, dayRecord, measuredBottleneck, type Answer, type BottleneckChoice, type Command, type PlaytestFile, type PlaytestSession, type World } from '../sim';

const KEY = 'timber-yard/playtests';
const TESTER_KEY = 'timber-yard/tester';
declare const __BUILD__: string;
export const BUILD = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev';

/**
 * Records playtest sessions in the browser. Each page load or new game starts a new segment with its own
 * start snapshot, so every segment replays exactly even if the last autosave was a few seconds behind.
 * Nothing leaves the browser until the tester exports.
 */
export class PlaytestRecorder {
  sessions: PlaytestSession[] = [];
  current: PlaytestSession | null = null;
  private realStart = performance.now();

  constructor() {
    try { this.sessions = JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { this.sessions = []; }
  }

  get tester() { return localStorage.getItem(TESTER_KEY) ?? ''; }
  set tester(v: string) { localStorage.setItem(TESTER_KEY, v.trim().slice(0, 40)); }

  /** Begin a new segment for this world. */
  attach(w: World) {
    this.current = newSession(w, this.tester, BUILD);
    this.realStart = performance.now();
    this.sessions.push(this.current);
    this.persist();
  }

  detach() { this.persist(); this.current = null; }

  record(tick: number, cmd: Command) {
    this.current?.commands.push({ tick, cmd });
  }

  /** Close out a day: metrics plus the tester's answer. Returns what was measured, for the report. */
  day(w: World, said: BottleneckChoice, note: string, realMs: number): Answer | null {
    const s = this.current;
    if (!s) return null;
    const d = dayRecord(w);
    if (!d) return null;
    s.days.push(d);
    const m = measuredBottleneck(w);
    const a: Answer = { day: d.day, said, note: note.trim().slice(0, 500), measured: m.cause, measuredSeconds: m.seconds, realMs };
    s.answers.push(a);
    this.touch(w);
    this.persist();
    return a;
  }

  touch(w: World) {
    if (this.current) this.current.final = { tick: w.tick, cash: w.cash, realSeconds: Math.round((performance.now() - this.realStart) / 1000) };
  }

  persist() {
    // drop empty segments (opened and closed without play) to keep storage small
    const keep = this.sessions.filter((s) => s === this.current || s.commands.length || s.days.length);
    this.sessions = keep;
    try { localStorage.setItem(KEY, JSON.stringify(keep)); } catch (e) { console.warn('playtest storage full', e); }
  }

  stats() {
    const days = this.sessions.reduce((a, s) => a + s.days.length, 0);
    return { segments: this.sessions.length, days };
  }

  export(w: World) {
    this.touch(w);
    this.persist();
    const file: PlaytestFile = { kind: 'timber-yard-playtests', exportedAt: new Date().toISOString(), sessions: this.sessions };
    const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const who = (this.tester || 'tester').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
    a.download = `timber-yard-playtest-${who}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  clear() {
    this.sessions = this.current ? [this.current] : [];
    if (this.current) { this.current.commands = []; this.current.days = []; this.current.answers = []; }
    this.persist();
  }
}

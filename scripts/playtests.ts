// Compare exported playtest files.
// Usage: npx vite-node scripts/playtests.ts file1.json [file2.json ...]
import { readFileSync } from 'node:fs';
import { summarize, money, BOTTLENECK_CHOICES, type PlaytestFile, type PlaytestSession } from '../src/sim';

const files = process.argv.slice(2);
if (!files.length) { console.error('usage: playtests.ts <export.json> [...]'); process.exit(1); }

const sessions: PlaytestSession[] = [];
for (const f of files) {
  const j = JSON.parse(readFileSync(f, 'utf8')) as PlaytestFile | PlaytestSession;
  if ('sessions' in j) sessions.push(...j.sessions); else sessions.push(j);
}

const short: Record<string, string> = { starved: 'inputs', waste_blocked: 'waste', output_blocked: 'racks full', shipping_full: 'shipping', worker_busy: 'workers', unsure: 'unsure', skipped: 'skipped', none: 'none' };
const pad = (s: string | number, n: number) => String(s).padEnd(n);

// group segments by tester
const byTester = new Map<string, PlaytestSession[]>();
for (const s of sessions) {
  const k = s.tester || '(anonymous)';
  byTester.set(k, [...(byTester.get(k) ?? []), s]);
}

console.log(`\n${sessions.length} segment(s) from ${byTester.size} tester(s)\n`);
console.log(pad('tester', 16) + pad('segs', 6) + pad('days', 6) + pad('final cash', 12) + pad('contracts', 11) + pad('read = measured', 17) + pad('replay', 8) + 'product mix');
for (const [tester, segs] of byTester) {
  const sums = segs.map((s) => summarize(s));
  const last = sums[sums.length - 1];
  const days = sums.reduce((a, s) => a + s.days, 0);
  const done = Math.max(...sums.map((s) => s.contractsDone));
  const missed = sums.reduce((a, s) => a + s.contractsMissed, 0);
  const ans = sums.reduce((a, s) => a + s.answered, 0), agr = sums.reduce((a, s) => a + s.agreed, 0);
  const replay = sums.every((s) => s.replayOk) ? 'ok' : `${sums.filter((s) => !s.replayOk).length} bad`;
  console.log(pad(tester, 16) + pad(segs.length, 6) + pad(days, 6) + pad(money(last.finalCash), 12) + pad(`✓${done} ✗${missed}`, 11) + pad(ans ? `${agr}/${ans}` : '—', 17) + pad(replay, 8) + last.productMix);
}

// what players said vs what the yard measured, across everyone
const matrix = new Map<string, number>();
const answers = sessions.flatMap((s) => s.answers);
for (const a of answers) {
  const k = `${short[a.said]} → ${short[a.measured ?? 'none']}`;
  matrix.set(k, (matrix.get(k) ?? 0) + 1);
}
console.log('\nBottleneck: player said → game measured');
for (const [k, n] of [...matrix].sort((a, b) => b[1] - a[1])) console.log(`  ${pad(n, 4)}${k}`);
const misread = BOTTLENECK_CHOICES.filter((c) => c.id !== 'unsure').map((c) => {
  const m = answers.filter((a) => a.measured === c.id);
  return { c: short[c.id], n: m.length, hit: m.filter((a) => a.said === c.id).length };
}).filter((x) => x.n);
if (misread.length) {
  console.log('\nWhen the game measured X, how often players named X (low = that stall does not read in the yard)');
  for (const x of misread) console.log(`  ${pad(x.c, 12)}${x.hit}/${x.n}`);
}

// notes and timelines
const notes = sessions.flatMap((s) => s.answers.filter((a) => a.note).map((a) => `  d${a.day} ${s.tester || 'anon'}: ${a.note}`));
if (notes.length) console.log('\nNotes\n' + notes.join('\n'));
console.log('\nDecisions');
for (const [tester, segs] of byTester) {
  const t = segs.flatMap((s) => summarize(s, false).timeline);
  console.log(`  ${tester}: ${t.slice(0, 18).join(' · ')}${t.length > 18 ? ` · …(+${t.length - 18})` : ''}`);
}
console.log('\nDaily');
for (const s of sessions) for (const d of s.days) {
  console.log(`  ${pad(s.tester || 'anon', 14)} d${pad(d.day, 3)} net ${pad(money(d.net), 9)} cash ${pad(money(d.cash), 9)} crew ${pad(Math.round(d.crewBusy * 100) + '%', 5)} idle ${pad(Math.round(d.machinesIdle * 100) + '%', 5)} waste ${pad((d.stallSeconds.waste_blocked ?? 0) + 's', 6)} first sale ${d.firstSaleSec ?? '—'}`);
}

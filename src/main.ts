import {
  apply, BUILDINGS, CHAPTERS, diagnose, bestMoveRotation, planBelt, canBuildBelt, describeBelt, isSource, TPS, bestRotation, buildingAt, canBuyLand, chapterDef, createWorld, deserialize, money,
  landCost, serialize, step, loadFirst, factoryYard, BOTTLENECK_CHOICES, type BottleneckChoice, bigYard, saveSchema, SCHEMA, type BuildingKind, type Command, type Fx, type Result, type Scenario, type World,
} from './sim';
import { Renderer, type ViewState } from './render/renderer';
import { UI, placementTip, moveTip, type Game, type Settings, type Tool } from './ui/ui';
import { Music, Sfx } from './ui/audio';
import { PlaytestRecorder } from './ui/playtest';

const SAVE_KEY = 'timber-yard/save';
const LAST_GOOD_KEY = 'timber-yard/last-good';
const SETTINGS_KEY = 'timber-yard/settings';
const STEP_MS = 1000 / TPS;

const canvas = document.getElementById('yard') as HTMLCanvasElement;
const tip = document.getElementById('tip')!;
const overlay = document.getElementById('overlay')!;
const dialog = document.getElementById('dialog')!;
const renderer = new Renderer(canvas);
const sfx = new Sfx();
const music = new Music();
const playtest = new PlaytestRecorder();
const recording = () => game.settings.playtest && !(window as unknown as { saveDisabled?: boolean }).saveDisabled;

function loadSettings(): Settings {
  const d: Settings = { sfx: 0.5, music: 0.35, hints: true, playtest: false, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, autoPauseDialogs: true };
  try { return { ...d, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }; } catch { return d; }
}

const view: ViewState = { hover: null, cursor: null, selected: null, mode: 'select', buildKind: null, buildRot: 0, placeOk: false, reduced: false };

const game: Game & { dialogOpen: boolean; lastSave: number } = {
  moveId: null,
  beltMode: false,
  w: createWorld(1),
  speed: 1,
  paused: true,
  tool: null,
  selected: null,
  buildKind: null,
  confirmRemove: null,
  settings: loadSettings(),
  dialogOpen: false,
  lastSave: 0,
  issue(c: Command): Result {
    const r = applyCmd(c);
    if (!r.ok) flash(r.reason);
    return r;
  },
  setTool(t: Tool | null) {
    game.tool = t;
    if (t !== 'build') { game.buildKind = null; view.buildKind = null; }
    view.mode = t === 'land' ? 'land' : t === 'build' && game.buildKind ? 'build' : 'select';
    if (view.mode === 'select') showTip(null);
    canvas.classList.toggle('placing', view.mode !== 'select');
  },
  setSpeed(s: number) { game.speed = s; game.paused = false; },
  togglePause() { game.paused = !game.paused; },
  startBuild(kind: string) {
    game.moveId = null;
    if (game.beltMode && kind !== '') { game.beltMode = false; view.beltPreview = null; view.beltSrc = null; }
    if (!kind) { game.buildKind = null; view.buildKind = null; view.mode = 'select'; canvas.classList.remove('placing'); showTip(null); return; }
    game.tool = 'build';
    game.buildKind = kind;
    view.buildKind = kind;
    view.mode = 'build';
    canvas.classList.add('placing');
    canvas.focus();
  },
  startBelt(on: boolean) {
    game.startBuild('');
    game.beltMode = on;
    beltSrc = null;
    view.beltSrc = null;
    view.beltPreview = null;
    view.mode = on ? 'belt' : 'select';
    canvas.classList.toggle('placing', on);
    if (on) { game.select(null); canvas.focus(); }
    showTip(null);
  },
  startMove(id: string) {
    const b = game.w.buildings[id];
    if (!b) return;
    game.startBuild(b.kind);
    game.moveId = id;
    game.tool = null;
    view.buildRot = b.rot;
    forced = null;
  },
  select(s) { game.selected = s; view.selected = s; game.confirmRemove = null; },
  menu() { showMenu(); },
  centerOn(x: number, y: number) { renderer.centerOn(game.w, x, y); },
};

function applyCmd(c: Command): Result {
  // Commands apply between ticks: the loop never runs mid-command.
  const tick = game.w.tick;
  const r = apply(game.w, c);
  if (r.ok) {
    if (recording()) playtest.record(tick, c);
    sfx.unlock();
    if (['place', 'upgrade', 'stationUpgrade', 'hire', 'buyLand', 'accept'].includes(c.t)) save();
  }
  return r;
}

const ui = new UI(game);

// ---------- saves ----------
function save() {
  if ((window as unknown as { saveDisabled?: boolean }).saveDisabled) return;
  try {
    // the factory showcase keeps its own slot so it never overwrites a campaign
    const [key, lastGood] = game.w.chapterFlags.factory ? [`${SAVE_KEY}-factory`, `${LAST_GOOD_KEY}-factory`] : [SAVE_KEY, LAST_GOOD_KEY];
    const prev = localStorage.getItem(key);
    if (prev) localStorage.setItem(lastGood, prev);
    localStorage.setItem(key, serialize(game.w));
    game.lastSave = performance.now();
  } catch (e) {
    console.warn('save failed', e);
  }
}

function loadSaved(): World | null {
  const main = localStorage.getItem(SAVE_KEY), lastGood = localStorage.getItem(LAST_GOOD_KEY);
  const r = loadFirst([main, lastGood]);
  if (!r) return null;
  const text = r.index === 0 ? main! : lastGood!;
  const v = saveSchema(text);
  // Keep the untouched original before a migrated copy ever overwrites it.
  if (v !== null && v < SCHEMA) localStorage.setItem(`timber-yard/pre-migration-v${v}`, text);
  if (r.index > 0) console.warn('Current save unreadable; loaded last-good snapshot.');
  return r.world;
}

function newGame(scenario: Scenario | 'factory') {
  const seed = (Math.random() * 2 ** 31) | 0;
  setWorld(scenario === 'factory' ? factoryYard(seed).w : createWorld(seed, scenario));
  if (scenario === 'factory') { renderer.cam.zoom = 1.45; renderer.centerOn(game.w, 10.5, 4.5); }
  save();
}

function setWorld(w: World) {
  game.w = w;
  if (recording()) playtest.attach(w);
  lastLogTick = w.log.length ? w.log[w.log.length - 1].tick : -1;
  lastStatus.clear();
  game.select(null);
  game.setTool(null);
  renderer.particles = [];
  renderer.floaters = [];
  renderer.centerOn(w, 2.5, 2);
}

function exportSave() {
  const blob = new Blob([serialize(game.w)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `timber-yard-day${Math.floor(game.w.tick / (90 * TPS)) + 1}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function importSave() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    const f = inp.files?.[0];
    if (!f) return;
    try {
      setWorld(deserialize(await f.text()));
      save();
      closeDialog();
    } catch (e) {
      flash(`Import failed: ${(e as Error).message}`);
    }
  };
  inp.click();
}

// ---------- dialogs ----------
let wasPaused = false;
function openDialog(html: string, onBind?: () => void) {
  if (!game.dialogOpen) wasPaused = game.paused;
  game.dialogOpen = true;
  game.paused = true;
  overlay.hidden = false;
  dialog.innerHTML = html;
  onBind?.();
  (dialog.querySelector('button') as HTMLButtonElement | null)?.focus();
}
function closeDialog(resume = true) {
  overlay.hidden = true;
  game.dialogOpen = false;
  game.paused = resume ? wasPaused : true;
  canvas.focus();
}

function bind(map: Record<string, () => void>) {
  dialog.querySelectorAll<HTMLElement>('[data-d]').forEach((el) => el.addEventListener('click', () => map[el.dataset.d!]?.()));
}

const HELP = `<div class="help">
  <div><kbd>Space</kbd> pause</div><div><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> speed</div>
  <div><kbd>B</kbd> build · <kbd>L</kbd> land</div><div><kbd>T</kbd> logs · <kbd>H</kbd> crew</div>
  <div><kbd>U</kbd> upgrades · <kbd>M</kbd> market</div><div><kbd>G</kbd> goals</div>
  <div><kbd>←↑→↓</kbd> move cursor</div><div><kbd>Enter</kbd> inspect / place</div>
  <div><kbd>R</kbd> rotate</div><div><kbd>P</kbd> pause station</div>
  <div><kbd>[</kbd> <kbd>]</kbd> cycle stations</div><div><kbd>N</kbd> next stalled station</div>
  <div><kbd>Esc</kbd> cancel / menu</div><div>Wheel zoom · drag pan</div></div>`;

function showTitle() {
  const saved = loadSaved();
  openDialog(`<div class="kicker">A wood-products business</div><h1>Timber Yard</h1><div class="title-art"></div>
    <p>Buy logs, place equipment, and decide what to make. Your crew hauls everything automatically, and every stack, cart and stalled saw is visible in the yard.</p>
    <div class="btns">
      ${saved ? `<button class="btn" data-d="cont">Continue · day ${Math.floor(saved.tick / (90 * TPS)) + 1}, ${money(saved.cash)}</button>` : ''}
      <button class="btn ${saved ? 'ghost' : ''}" data-d="new">New campaign</button>
      <button class="btn ghost" data-d="fix" title="One splitter, $100, a board contract. Three days.">Economy fixture</button>
      <button class="btn ghost" data-d="factory" title="A finished plant: 29 stations and 51 conveyors on a big lot. Watch it run, or take it apart.">Factory showcase</button>
      <button class="btn ghost" data-d="imp">Import save…</button>
    </div>${HELP}`, () => bind({
    cont: () => { setWorld(saved!); closeDialog(false); game.paused = false; },
    new: () => { newGame('campaign'); closeDialog(false); showChapter(1); },
    fix: () => { newGame('fixture'); closeDialog(false); game.paused = false; game.setTool('goals'); },
    factory: () => { newGame('factory'); closeDialog(false); game.paused = false; game.speed = 2; },
    imp: importSave,
  }));
}

function showChapter(n: number) {
  if (n > CHAPTERS.length) {
    openDialog(`<div class="kicker">Campaign complete</div><h1>Established</h1><div class="title-art"></div><p>A full year, loyal buyers, and payroll covered. The yard keeps running in sandbox mode.</p><div class="btns"><button class="btn" data-d="ok">Keep going</button></div>`, () => bind({ ok: () => closeDialog() }));
    return;
  }
  const ch = chapterDef(n);
  openDialog(`<div class="kicker">Chapter ${n} of ${CHAPTERS.length}</div><h1>${ch.title}</h1><div class="title-art"></div><p>${ch.intro}</p>
    <p><b style="color:var(--ink)">Unlocked:</b> ${ch.unlocks}</p>
    <div class="obj" style="border:0;flex-direction:column;gap:4px">${ch.objectives.map((o) => `<div>• ${o.text}</div>`).join('')}</div>
    <div class="btns"><button class="btn" data-d="ok">${n === 1 ? 'Start' : 'Continue'}</button></div>`, () => bind({
    ok: () => { closeDialog(false); game.paused = false; if (n === 1) game.setTool('build'); if (n === 2) game.setTool('market'); },
  }));
}

// ---------- playtest ----------
function startPlaytest(after?: () => void) {
  openDialog(`<div class="kicker">Playtest mode</div><h1>Thanks for testing</h1><div class="title-art"></div>
    <p>At the end of each in-game day you'll get one question: what held your yard back? Answer from your gut, then you'll see what the game measured.</p>
    <p>The game records your actions and in-game numbers so the designer can replay your session. It stays in this browser until you choose <b>Menu → Export playtest data</b> and send the file.</p>
    <label>Name or initials (optional) <input type="text" id="ptname" maxlength="40" value="${playtest.tester.replace(/"/g, '&quot;')}" style="flex:1;max-width:220px;background:#1a1510;color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:6px 8px"></label>
    <div class="btns"><button class="btn" data-d="go">Start recording</button><button class="btn ghost" data-d="no">Not now</button></div>`, () => bind({
    go: () => {
      playtest.tester = (document.getElementById('ptname') as HTMLInputElement).value;
      game.settings.playtest = true;
      applySettings();
      playtest.attach(game.w);
      closeDialog();
      after?.();
    },
    no: () => { closeDialog(); after?.(); },
  }));
}

function askBottleneck() {
  const w = game.w;
  const ended = w.days.length >= 2 ? w.days[w.days.length - 2].day : 1;
  const t0 = performance.now();
  let note = '';
  const finish = (said: BottleneckChoice) => {
    note = (document.getElementById('ptnote') as HTMLTextAreaElement | null)?.value ?? '';
    const a = playtest.day(w, said, note, Math.round(performance.now() - t0));
    closeDialog();
    ui.showReport(w, a ? { said: BOTTLENECK_CHOICES.find((c) => c.id === a.said)?.label ?? 'Skipped', measured: a.measured } : undefined);
  };
  openDialog(`<div class="kicker">Day ${ended} closed · playtest</div><h1>Quick question</h1><div class="title-art"></div>
    <p>Before you see the numbers: <b style="color:var(--ink)">what held your yard back most today?</b></p>
    <div class="btns" style="flex-direction:column;align-items:stretch">${BOTTLENECK_CHOICES.map((c) => `<button class="btn ${c.id === 'unsure' ? 'ghost' : ''}" data-d="${c.id}" style="text-align:left">${c.label}</button>`).join('')}</div>
    <label style="flex-direction:column;align-items:stretch;gap:4px;margin-top:10px">Anything else? (optional)
      <textarea id="ptnote" rows="2" maxlength="500" style="background:#1a1510;color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:13px var(--body)"></textarea></label>
    <div class="btns"><button class="btn ghost" data-d="skip">Skip</button></div>`, () => {
    bind(Object.fromEntries([...BOTTLENECK_CHOICES.map((c) => [c.id, () => finish(c.id)]), ['skip', () => finish('skipped')]]));
  });
}

function showMenu() {
  const s = game.settings;
  openDialog(`<div class="kicker">Paused</div><h1>Menu</h1><div class="title-art"></div>
    <label>Effects volume <input type="range" min="0" max="1" step="0.05" value="${s.sfx}" data-s="sfx"></label>
    <label>Music volume <input type="range" min="0" max="1" step="0.05" value="${s.music}" data-s="music"></label>
    <label>Reduced motion <input type="checkbox" ${s.reduced ? 'checked' : ''} data-s="reduced"></label>
    <label>Show hints <input type="checkbox" ${s.hints ? 'checked' : ''} data-s="hints"></label>
    <p style="font-size:12px">Autosaves at each day change, after purchases, and every 30 seconds.</p>
    <div class="btns">
      <button class="btn" data-d="resume">Resume</button>
      <button class="btn ghost" data-d="save">Save now</button>
      <button class="btn ghost" data-d="exp">Export save</button>
      <button class="btn ghost" data-d="imp">Import save…</button>
      <button class="btn ghost" data-d="title">Title screen</button>
    </div>
    <h3 style="margin-top:18px">Playtest</h3>
    ${s.playtest
      ? `<p style="font-size:12px;margin:4px 0">Recording${playtest.tester ? ` as <b>${playtest.tester.replace(/</g, '&lt;')}</b>` : ''}: ${playtest.stats().days} day${playtest.stats().days === 1 ? '' : 's'} across ${playtest.stats().segments} segment${playtest.stats().segments === 1 ? '' : 's'}. Nothing leaves this browser until you export.</p>
        <div class="btns" style="margin-top:6px"><button class="btn" data-d="ptexport">Export playtest data</button><button class="btn ghost" data-d="ptstop">Stop playtest mode</button>`
      : `<p style="font-size:12px;margin:4px 0">Answer one question at the end of each day, then export a file for the designer.</p><div class="btns" style="margin-top:6px"><button class="btn ghost" data-d="ptstart">Start playtest mode</button>`}
    </div>${HELP}`, () => {
    bind({
      resume: () => closeDialog(),
      save: () => { save(); flash('Saved.'); },
      exp: exportSave,
      imp: importSave,
      title: () => { save(); closeDialog(false); showTitle(); },
      ptexport: () => { playtest.export(game.w); flash('Playtest file downloaded.'); },
      ptstop: () => { playtest.detach(); s.playtest = false; applySettings(); showMenu(); },
      ptstart: () => { closeDialog(false); startPlaytest(); },
    });
    dialog.querySelectorAll<HTMLInputElement>('[data-s]').forEach((el) => el.addEventListener('input', () => {
      if (el.dataset.s === 'sfx') s.sfx = Number(el.value);
      if (el.dataset.s === 'reduced') s.reduced = el.checked;
      if (el.dataset.s === 'music') s.music = Number(el.value);
      if (el.dataset.s === 'hints') { s.hints = el.checked; if (s.hints) game.w.coach.dismissed = []; }
      applySettings();
    }));
  });
}

function applySettings() {
  sfx.volume = game.settings.sfx;
  music.volume = game.settings.music;
  view.reduced = game.settings.reduced;
  document.body.classList.toggle('reduced', game.settings.reduced);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(game.settings));
}

const announcer = document.getElementById('announcer')!;
function announce(text: string) {
  announcer.textContent = '';
  requestAnimationFrame(() => { announcer.textContent = text; });
}
const lastStatus = new Map<string, string>();
const lastStallSay = new Map<string, number>();
let lastLogTick = -1;
function watchForAnnouncements() {
  const w = game.w;
  for (const b of Object.values(w.buildings)) {
    const prev = lastStatus.get(b.id);
    lastStatus.set(b.id, b.status);
    if (prev === b.status || (b.status !== 'waste_blocked' && b.status !== 'output_blocked')) continue;
    const now = performance.now();
    if ((lastStallSay.get(b.id) ?? 0) + 30000 > now) continue;
    lastStallSay.set(b.id, now);
    const d = diagnose(w, b);
    announce(`${BUILDINGS[b.kind].name} stopped. ${d.title}. ${d.hint}`);
  }
  for (const l of w.log) {
    if (l.tick <= lastLogTick) continue;
    if (l.kind === 'warn' || l.kind === 'contract' || l.kind === 'chapter') announce(l.text);
  }
  lastLogTick = w.log.length ? w.log[w.log.length - 1].tick : lastLogTick;
}

/** Keyboard navigation between stations: ] next, [ previous, N next with a problem. */
function cycleStation(dir: number, problemsOnly = false) {
  const w = game.w;
  const list = Object.values(w.buildings)
    .filter((b) => !problemsOnly || ['waste_blocked', 'output_blocked'].includes(b.status) || (b.status === 'starved' && b.cycles > 0))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  if (!list.length) { announce(problemsOnly ? 'No stalled stations.' : 'No stations.'); return; }
  const cur = game.selected?.kind === 'building' ? list.findIndex((b) => b.id === game.selected!.id) : -1;
  const b = list[(cur + dir + list.length) % list.length];
  game.select({ kind: 'building', id: b.id });
  view.cursor = [b.x, b.y];
  renderer.centerOn(w, b.x + 0.5, b.y + 0.5);
  const d = diagnose(w, b);
  announce(`${BUILDINGS[b.kind].name}. ${d.title}. ${d.hint}`);
}

let flashTimer = 0;
function flash(text: string) {
  const el = document.getElementById('log')!;
  const d = document.createElement('div');
  d.className = 'warn';
  d.textContent = text;
  el.prepend(d);
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => ui.update(), 2500);
}

// ---------- input ----------
let drag: { x: number; y: number; cx: number; cy: number; moved: boolean; button: number } | null = null;
let mouse: [number, number] | null = null;

function tileAt(mx: number, my: number): [number, number] {
  const [gx, gy] = renderer.screenToGrid(mx, my);
  return [Math.floor(gx), Math.floor(gy)];
}

function refreshPlacement() {
  const w = game.w;
  const t = view.hover ?? view.cursor;
  if (view.mode === 'build' && game.buildKind && t) {
    const key = `${t[0]},${t[1]}`;
    if (forced && forced.tile !== key) forced = null;
    const mv = game.moveId;
    const rot = forced ? forced.rot : mv ? bestMoveRotation(w, mv, t[0], t[1], view.buildRot) : bestRotation(w, game.buildKind as BuildingKind, t[0], t[1], view.buildRot);
    placementRot = rot;
    view.buildRot = rot;
    const r = mv ? moveTip(w, mv, t[0], t[1], rot) : BUILDINGS[game.buildKind as BuildingKind] ? placementTip(w, game.buildKind, t[0], t[1], rot) : '';
    view.placeOk = r.includes('class="ok"');
    showTip(r);
  } else if (view.mode === 'belt' && t) {
    const b = buildingAt(w, t[0], t[1]);
    view.beltPreview = null;
    if (!beltSrc) {
      const src = b && beltSourceOk(b) ? b : null;
      showTip(src ? `<b>Take from: ${BUILDINGS[src.kind].name}</b><span class="ok">Click to start a conveyor here</span>`
        : `<b>Conveyor</b><span>Click the station to take goods from. Esc when done.</span>`);
    } else if (b && b.id !== beltSrc) {
      const p = planBelt(w, beltSrc, b.id);
      const r = canBuildBelt(w, beltSrc, b.id);
      const from = BUILDINGS[w.buildings[beltSrc].kind].name, to = BUILDINGS[b.kind].name;
      if ('reason' in p) showTip(`<b>${from} → ${to}</b><span class="bad">${p.reason}</span>`);
      else {
        view.beltPreview = { src: beltSrc, dst: b.id, tiles: p.tiles, ok: r.ok };
        const carries = describeBelt(w, { src: beltSrc, dst: b.id } as never).carries.join(', ');
        showTip(`<b>${from} → ${to} · ${p.tiles.length} tiles · ${money(p.cost)}</b><span>Carries ${carries}</span>${r.ok ? '<span class="ok">Click to build</span>' : `<span class="bad">${(r as { reason: string }).reason}</span>`}`);
      }
    } else showTip(`<b>From: ${BUILDINGS[w.buildings[beltSrc].kind].name}</b><span>Now click the station to deliver to. Esc picks a different source.</span>`);
    view.beltSrc = beltSrc;
  } else if (view.mode === 'land' && t) {
    const r = canBuyLand(w, t[0], t[1]);
    showTip(r.ok ? `<b>Buy plot · ${money(landCost(w.landBought))}</b><span class="ok">Click or Enter</span>` : `<span class="bad">${r.reason}</span>`);
  } else showTip(null);
}
let placementRot = 0;
let beltSrc: string | null = null;
const beltSourceOk = (b: { id: string; kind: BuildingKind }) => Object.values(game.w.buildings[b.id].buffers).some((id) => isSource(game.w, game.w.bufferList[id]));
let lastPlaced: string | null = null;
// R picks a specific rotation for the hovered tile, even if another side would also work.
let forced: { tile: string; rot: number } | null = null;

function showTip(html: string | null) {
  // follow the mouse, or the keyboard cursor when there's no hover
  const at = mouse && view.hover ? mouse : view.cursor ? renderer.gridToScreen(view.cursor[0] + 1, view.cursor[1] + 0.5) : null;
  if (!html || !at) { tip.hidden = true; return; }
  tip.hidden = false;
  tip.innerHTML = html;
  tip.style.left = `${at[0]}px`;
  tip.style.top = `${at[1]}px`;
  if (!view.hover) announce(tip.textContent ?? '');
}

function actAt(t: [number, number], mx?: number, my?: number) {
  const w = game.w;
  if (view.mode === 'build' && game.buildKind) {
    if (game.moveId) {
      const id = game.moveId;
      const r = game.issue({ t: 'move', id, x: t[0], y: t[1], rot: placementRot });
      if (r.ok) { game.startBuild(''); game.select({ kind: 'building', id }); }
      return;
    }
    const r = game.issue({ t: 'place', kind: game.buildKind as BuildingKind, x: t[0], y: t[1], rot: placementRot });
    if (r.ok) {
      const b = buildingAt(w, t[0], t[1]);
      if (b) { game.select({ kind: 'building', id: b.id }); lastPlaced = b.id; }
      game.startBuild('');
    }
    return;
  }
  if (view.mode === 'land') { game.issue({ t: 'buyLand', x: t[0], y: t[1] }); return; }
  if (view.mode === 'belt') {
    const b = buildingAt(w, t[0], t[1]);
    if (!b) return;
    if (!beltSrc) { if (beltSourceOk(b)) { beltSrc = b.id; refreshPlacement(); } else flash('That station has nothing to send.'); return; }
    if (b.id === beltSrc) return;
    if (game.issue({ t: 'belt', src: beltSrc, dst: b.id }).ok) {
      flash(`Conveyor built. Click another destination from the same ${BUILDINGS[w.buildings[beltSrc].kind].name.toLowerCase()}, or Esc.`);
      refreshPlacement();
    }
    return;
  }
  if (mx !== undefined && my !== undefined) {
    const wid = renderer.pickWorker(w, mx, my, 0);
    if (wid) { game.select({ kind: 'worker', id: wid }); return; }
  }
  const b = buildingAt(w, t[0], t[1]);
  if (b) { game.select({ kind: 'building', id: b.id }); return; }
  // belts on this tile: clicking again cycles through them
  const here = Object.values(w.belts).filter((c) => c.tiles.some(([x, y]) => x === t[0] && y === t[1]));
  if (here.length) {
    const cur = game.selected?.kind === 'belt' ? here.findIndex((c) => c.id === game.selected!.id) : -1;
    game.select({ kind: 'belt', id: here[(cur + 1) % here.length].id });
    return;
  }
  game.select(null);
}

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, cx: renderer.cam.x, cy: renderer.cam.y, moved: false, button: e.button };
  sfx.unlock();
  music.unlock();
});
canvas.addEventListener('pointermove', (e) => {
  mouse = [e.clientX, e.clientY];
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; canvas.classList.add('grabbing'); }
    if (drag.moved) { renderer.cam.x = drag.cx + dx; renderer.cam.y = drag.cy + dy; }
  }
  view.hover = tileAt(e.clientX, e.clientY);
  refreshPlacement();
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && !drag.moved && drag.button === 0) actAt(tileAt(e.clientX, e.clientY), e.clientX, e.clientY);
  if (drag && !drag.moved && drag.button === 2) {
    if (view.mode === 'belt') { if (beltSrc) { beltSrc = null; view.beltSrc = null; view.beltPreview = null; refreshPlacement(); } else game.startBelt(false); }
    else { game.startBuild(''); if (view.mode === 'land') game.setTool(null); }
  }
  drag = null;
  canvas.classList.remove('grabbing');
});
canvas.addEventListener('pointerleave', () => { view.hover = null; mouse = null; showTip(null); });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  renderer.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });
window.addEventListener('blur', () => { drag = null; canvas.classList.remove('grabbing'); });

window.addEventListener('keydown', (e) => {
  const tgt = e.target as HTMLElement;
  const typing = tgt instanceof HTMLInputElement || tgt instanceof HTMLSelectElement || tgt instanceof HTMLTextAreaElement;
  if (typing && !(game.dialogOpen && (e.key === 'Tab' || e.key === 'Escape'))) return;
  // let focused buttons activate natively
  if (tgt instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return;
  if (game.dialogOpen) {
    if (e.key === 'Escape') closeDialog();
    if (e.key === 'Tab') {
      // keep focus inside the dialog
      const f = [...dialog.querySelectorAll<HTMLElement>('button, input, select, [tabindex]')].filter((x) => !x.hasAttribute('disabled'));
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      const n = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i + 1) % f.length;
      f[n].focus();
      e.preventDefault();
    }
    return;
  }
  if ((e.metaKey || e.ctrlKey) && (e.key === 'z' || e.key === 'Z')) {
    e.preventDefault();
    if (lastPlaced && game.w.buildings[lastPlaced]) { if (game.issue({ t: 'undo', id: lastPlaced }).ok) { game.select(null); lastPlaced = null; } }
    else flash('Nothing to undo.');
    ui.update();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  const tools: Record<string, Tool> = { b: 'build', l: 'land', t: 'logs', h: 'crew', u: 'upgrades', m: 'market', g: 'goals' };
  if (k === ' ') { e.preventDefault(); game.togglePause(); }
  else if (k === '1') game.setSpeed(1);
  else if (k === '2') game.setSpeed(2);
  else if (k === '3' || k === '4') game.setSpeed(4);
  else if (tools[k.toLowerCase()]) { const t = tools[k.toLowerCase()]; game.setTool(game.tool === t ? null : t); }
  else if (k === 'Escape') {
    if (view.mode === 'belt') { if (beltSrc) { beltSrc = null; view.beltSrc = null; view.beltPreview = null; refreshPlacement(); } else game.startBelt(false); }
    else if (view.mode === 'build') game.startBuild('');
    else if (game.tool) game.setTool(null);
    else if (game.selected) game.select(null);
    else showMenu();
  } else if (k.startsWith('Arrow')) {
    e.preventDefault();
    const c = view.cursor ?? (game.selected?.kind === 'building' && game.w.buildings[game.selected.id] ? [game.w.buildings[game.selected.id].x, game.w.buildings[game.selected.id].y] as [number, number] : [2, 2] as [number, number]);
    const d: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const [dx, dy] = d[k];
    view.cursor = [Math.max(-1, Math.min(game.w.w, c[0] + dx)), Math.max(0, Math.min(game.w.h - 1, c[1] + dy))];
    view.hover = null;
    refreshPlacement();
  } else if (k === 'Enter') {
    if (view.cursor) actAt(view.cursor);
  } else if (k === 'r' || k === 'R') {
    if (view.mode === 'build') {
      const t = view.hover ?? view.cursor;
      if (t) { forced = { tile: `${t[0]},${t[1]}`, rot: (placementRot + 1) % 4 }; refreshPlacement(); }
    }
    else if (game.selected?.kind === 'building') game.issue({ t: 'rotate', id: game.selected.id });
  } else if (k === 'p' || k === 'P') {
    if (game.selected?.kind === 'building') { const b = game.w.buildings[game.selected.id]; if (b) game.issue({ t: 'pause', id: b.id, on: !b.paused }); }
  } else if (k === ']') cycleStation(1);
  else if (k === '[') cycleStation(-1);
  else if (k === 'n' || k === 'N') cycleStation(1, true);
  else if (k === 'Delete' || k === 'Backspace') {
    if (game.selected?.kind === 'building') game.confirmRemove = game.selected.id;
  } else return;
  ui.update();
});

window.addEventListener('resize', () => renderer.resize());
for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, () => { sfx.unlock(); music.unlock(); }, { capture: true });

// ---------- loop ----------
let acc = 0;
let lastT = performance.now();
let uiT = 0;
function frame(now: number) {
  const dt = Math.min(0.25, (now - lastT) / 1000);
  lastT = now;
  const fx: Fx[] = [];
  if (!game.paused && !game.dialogOpen) {
    acc += dt * 1000 * game.speed;
    let n = 0;
    while (acc >= STEP_MS && n < 40) { step(game.w, fx); acc -= STEP_MS; n++; }
    if (n === 40) acc = 0;
  }
  if (fx.length) {
    renderer.ingest(game.w, fx, view.reduced);
    sfx.play(game.w, fx);
    for (const e of fx) {
      if (e.t === 'day') { save(); if (recording()) askBottleneck(); else ui.showReport(game.w); }
      if (e.t === 'chapter') { save(); showChapter(e.chapter); }
    }
  }
  if (now - game.lastSave > 30000 && !game.paused) save();
  view.selected = game.selected;
  view.marker = ui.hintBuilding;
  view.selectedBelt = game.selected?.kind === 'belt' ? game.selected.id : null;
  document.body.classList.toggle('inspecting', !!game.selected);
  music.tick(!game.paused && !game.dialogOpen);
  const alpha = game.paused ? 0 : acc / STEP_MS;
  renderer.render(game.w, view, alpha, now / 1000, dt);
  if (now - uiT > 120) { ui.update(); watchForAnnouncements(); uiT = now; }
  requestAnimationFrame(frame);
}

applySettings();
renderer.resize();
renderer.centerOn(game.w, 2.5, 2);
ui.update();
const params = new URLSearchParams(location.search);
if (params.has('playtest') && !game.settings.playtest) {
  // opened from a playtest link: ask once, then continue to the title screen
  showTitle();
  startPlaytest(() => showTitle());
} else if (params.has('factory')) {
  newGame('factory');
  game.paused = false;
  game.speed = 2;
} else if (params.has('bench')) {
  // Profiling scenario (handoff §8): 30x30, 40 stations, 30 workers. Not saved.
  setWorld(bigYard().w);
  renderer.centerOn(game.w, 15, 15);
  renderer.cam.zoom = 1;
  renderer.centerOn(game.w, 15, 15);
  game.paused = false;
  game.speed = 4;
  (window as unknown as { saveDisabled: boolean }).saveDisabled = true;
} else showTitle();
requestAnimationFrame(frame);
// keep the current segment's end state fresh alongside autosaves
setInterval(() => { if (recording()) { playtest.touch(game.w); playtest.persist(); } }, 30000);
// frame-time sampling for profiling: ty.fps()
const frameTimes: number[] = [];
(function sample(t0: number) { requestAnimationFrame((t) => { frameTimes.push(t - t0); if (frameTimes.length > 300) frameTimes.shift(); sample(t); }); })(performance.now());
const fps = () => { const s = [...frameTimes].sort((a, b) => a - b); return { avgMs: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(2) }; };
window.addEventListener('beforeunload', () => { if (!game.dialogOpen) save(); if (recording()) { playtest.touch(game.w); playtest.persist(); } });

// debug handle for playtesting from the console
(window as unknown as { ty: unknown }).ty = { game, save, newGame, fps };

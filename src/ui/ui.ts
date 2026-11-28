import {
  BUILDINGS, BUILD_ORDER, ITEMS, MAX_ACTIVE_CONTRACTS, PICKUP_COST, SELLABLE, STATION_UPGRADES, STATION_UPGRADE_MIN_CYCLES,
  TPS, TRUCKS, UPGRADES, wageFor, payrollFor, saturationFloor, buf, buyerName, canHire, canOrder, canPickup, canRemove, canRotate,
  canStationUpgrade, canUpgrade, canUndo, BELT_TILE_COST, beltsOf, describeBelt, canFire, canMove, MOVE_COST, UNDO_TICKS, chapterDef, chapterUnlocked, day, diagnose, hireCost, landCost, milestoneProgress,
  money, nextPayroll, quoteFor, seasonOf, spotPrice, ticksToDayEnd, topStall, total, unlockedProducts, utilShare,
  DAY_TICKS, CHAPTERS, canPlace, get, type StallCause, BOTTLENECK_CHOICES, type Building, type Command, type ItemId, type Result, type SellableId,
  type StationUpgradeId, type UpgradeId, type World, type FeedMode, pads, logsOnHand, dayTick, isFixedDock, DOCK_KINDS,
} from '../sim';
import { KIND_COLORS } from '../render/buildings';
import { activeHint } from './coach';
import { morph } from './morph';

export type Tool = 'build' | 'land' | 'logs' | 'crew' | 'upgrades' | 'market' | 'goals';

export interface Settings { sfx: number; music: number; reduced: boolean; hints: boolean; playtest: boolean; autoPauseDialogs: boolean }

export interface Game {
  w: World;
  speed: number;
  paused: boolean;
  tool: Tool | null;
  selected: { kind: 'building' | 'worker' | 'belt'; id: string } | null;
  beltMode: boolean;
  startBelt(on: boolean): void;
  buildKind: string | null;
  confirmRemove: string | null;
  settings: Settings;
  issue(c: Command): Result;
  setTool(t: Tool | null): void;
  setSpeed(s: number): void;
  togglePause(): void;
  startBuild(kind: string): void;
  startMove(id: string): void;
  moveId: string | null;
  select(s: Game['selected']): void;
  menu(): void;
  centerOn(x: number, y: number): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const secs = (t: number) => `${Math.max(0, Math.ceil(t / TPS))}s`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const units_ = (i: ItemId, n: number) => `${n} ${n === 1 ? ITEMS[i].name : ITEMS[i].plural}`;

function btn(label: string, act: string, r: Result | true = true, cls = '') {
  const ok = r === true || r.ok;
  return `<button class="btn ${cls}" data-act="${esc(act)}" ${ok ? '' : `disabled title="${esc((r as { reason: string }).reason)}"`}>${label}</button>${ok ? '' : `<div class="why">${esc((r as { reason: string }).reason)}</div>`}`;
}

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'build', label: 'Build', key: 'B' },
  { id: 'land', label: 'Land', key: 'L' },
  { id: 'logs', label: 'Logs', key: 'T' },
  { id: 'crew', label: 'Crew', key: 'H' },
  { id: 'upgrades', label: 'Upgrades', key: 'U' },
  { id: 'market', label: 'Market', key: 'M' },
  { id: 'goals', label: 'Goals', key: 'G' },
];

export class UI {
  private els = {
    top: document.getElementById('topbar')!,
    strip: document.getElementById('strip')!,
    drawer: document.getElementById('drawer')!,
    insp: document.getElementById('inspector')!,
    log: document.getElementById('log')!,
    coach: document.getElementById('coach')!,
    report: document.getElementById('report')!,
  };
  hintTool: Tool | null = null;
  hintBuilding: string | null = null;
  private reportUntil = 0;
  private cache = new Map<HTMLElement, string>();

  constructor(private g: Game) {
    for (const el of Object.values(this.els)) el.addEventListener('click', (e) => this.onClick(e));
    this.els.drawer.addEventListener('change', (e) => this.onChange(e));
    this.els.insp.addEventListener('change', (e) => this.onChange(e));
    window.addEventListener('pointerdown', (e) => { this.pressed = e.target as Element; }, true);
    // release after the click event has been dispatched
    const release = () => setTimeout(() => { this.pressed = null; }, 0);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
  }

  private set(el: HTMLElement, html: string) {
    if (this.cache.get(el) === html) return;
    // Hold updates while a press is in progress inside this panel, so the click lands on the same node.
    if (this.pressed && el.contains(this.pressed)) return;
    // An open <select> would close, and a typed value would be lost.
    const a = document.activeElement;
    if (el.contains(a) && (a instanceof HTMLInputElement || a instanceof HTMLSelectElement || a instanceof HTMLTextAreaElement)) return;
    this.cache.set(el, html);
    morph(el, html); // patch in place: buttons keep their identity across live updates
  }
  private pressed: Element | null = null;

  update() {
    const g = this.g, w = g.w;
    this.set(this.els.top, this.topbar(w));
    this.set(this.els.strip, this.strip(w));
    const drawer = g.tool ? this.drawer(w, g.tool) : '';
    this.els.drawer.hidden = !g.tool;
    document.body.classList.toggle('drawer-open', !!g.tool);
    if (g.tool) this.set(this.els.drawer, drawer);
    const insp = this.inspector(w);
    this.els.insp.hidden = !insp;
    if (insp) this.set(this.els.insp, insp);
    this.set(this.els.log, w.log.slice(-6).reverse().map((l) => `<div class="${l.kind}">${esc(l.text)}</div>`).join(''));
    // coach
    const h = g.settings.hints ? activeHint(w) : null;
    this.hintTool = h?.tool ?? null;
    this.hintBuilding = h?.building?.(w)?.id ?? null;
    this.els.coach.hidden = !h;
    if (h) this.set(this.els.coach, `<span class="tag">${h.urgent ? 'Attention' : 'Next'}</span><span>${esc(h.text)}</span>
      ${h.tool && g.tool !== h.tool ? `<button class="btn ghost" data-act="tool:${h.tool}">Open ${TOOLS.find((t) => t.id === h.tool)!.label}</button>` : ''}
      ${this.hintBuilding ? `<button class="btn ghost" data-act="selb:${this.hintBuilding}">Show me</button>` : ''}
      <button class="close" data-act="dismiss:${h.id}" aria-label="Dismiss hint" title="Dismiss">×</button>`);
    this.els.coach.classList.toggle('urgent', !!h?.urgent);
    this.els.report.hidden = performance.now() > this.reportUntil;
  }

  /** End-of-day summary, shown briefly without pausing. */
  showReport(w: World, answer?: { said: string; measured: StallCause | null }) {
    const d = w.days[w.days.length - 2];
    if (!d) return;
    const net = d.revenue - d.spending - d.wages;
    const units = Object.entries(d.shipped).filter(([, n]) => n).map(([i, n]) => units_(i as ItemId, n!)).join(', ') || 'nothing shipped';
    const st = topStall(w);
    this.set(this.els.report, `<button class="close" data-act="closereport" aria-label="Close">×</button>
      <div class="kicker">Day ${d.day} closed</div>
      <div class="big ${net >= 0 ? 'up' : 'down'}">${net >= 0 ? '+' : ''}${money(net)}</div>
      <div class="kv"><span>Sales</span><span>${money(d.revenue)}</span><span>Spending</span><span>${money(d.spending)}</span><span>Wages</span><span>${money(d.wages)}</span></div>
      <div class="meta" style="margin-top:6px">${esc(units)}</div>
      ${st ? `<div class="callout" style="margin:8px 0 0"><b>Biggest stall:</b> ${esc(st.label)} (${st.seconds}s).${st.upgrades[0] ? ` <b>${st.upgrades[0].name}</b> could help.` : ''}</div>` : ''}
      ${answer ? `<div class="meta" style="margin-top:8px">You said: <b style="color:var(--ink)">${esc(answer.said)}</b><br>Game measured: <b style="color:var(--ink)">${answer.measured ? esc(STALL_LABELS[answer.measured]) : 'no major stall'}</b></div>` : ''}
      ${d.contractsMissed ? `<div class="why">Missed ${d.contractsMissed} contract${d.contractsMissed > 1 ? 's' : ''}.</div>` : ''}`);
    this.reportUntil = performance.now() + 14000;
    this.els.report.hidden = false;
  }

  // ---------- top bar ----------
  private topbar(w: World) {
    const d = day(w);
    const g = this.g;
    const speeds = [[0, '❚❚'], [1, '1×'], [2, '2×'], [4, '4×']] as const;
    const pay = nextPayroll(w);
    return `
      <div class="brand"><i></i>Timber Yard</div>${g.settings.playtest ? '<span class="rec" title="Playtest mode is recording. Export from the menu.">● REC</span>' : ''}
      <div class="stat"><small>Cash</small><b class="${w.cash < 0 ? 'neg' : ''}">${money(w.cash)}</b></div>
      <div class="stat"><small>Day ${d} · ${seasonOf(d).name}</small><div class="clock"><span style="width:${pct(dayTick(w) / DAY_TICKS)}"></span></div></div>
      <div class="stat"><small>Payroll in ${secs(ticksToDayEnd(w))}</small><b class="${w.cash < pay ? 'neg' : ''}">${money(pay)}</b></div>
      <div class="stat"><small>${w.chapterFlags.factory ? 'Scenario' : `Chapter ${Math.min(w.chapter, 4)}`}</small><b style="font:600 15px var(--display)">${w.chapterFlags.fixture ? 'Economy fixture' : w.chapterFlags.factory ? 'Factory showcase' : w.chapterFlags.sandbox ? 'Sandbox' : esc(chapterDef(w.chapter).title)}</b></div>
      <div class="spacer"></div>
      <div class="speeds" role="group" aria-label="Simulation speed">
        ${speeds.map(([s, l]) => `<button data-act="speed:${s}" aria-pressed="${s === 0 ? g.paused : !g.paused && g.speed === s}" title="${s === 0 ? 'Pause (Space)' : `${s}× speed`}">${l}</button>`).join('')}
      </div>
      <button class="iconbtn" data-act="menu" title="Menu (save, load, settings)">☰</button>`;
  }

  private strip(w: World) {
    const offers = w.contracts.filter((c) => c.state === 'offered').length;
    const ups = UPGRADES.filter((u) => canUpgrade(w, u.id).ok).length;
    const dots: Partial<Record<Tool, number>> = { market: offers, upgrades: ups };
    return TOOLS.map((t) => `<button data-act="tool:${t.id}" aria-pressed="${this.g.tool === t.id}" aria-keyshortcuts="${t.key}" class="${this.hintTool === t.id && this.g.tool !== t.id ? 'pulse' : ''}">
        <span>${t.label}</span><kbd>${t.key}</kbd>${dots[t.id] ? `<i class="dot">${dots[t.id]}</i>` : ''}</button>`).join('');
  }

  // ---------- drawers ----------
  private drawer(w: World, t: Tool): string {
    const head = (title: string, lead = '') => `<button class="close" data-act="tool:close" aria-label="Close">×</button><h2>${title}</h2>${lead ? `<p class="lead">${lead}</p>` : ''}`;
    switch (t) {
      case 'build': return head('Build', 'Pick equipment, then click an owned plot. <kbd>R</kbd> rotates the service side. Workers serve it from the marked tile.') + this.build(w);
      case 'land': return head('Land', `Highlighted plots touch your yard. Next plot costs <b class="num">${money(landCost(w.landBought))}</b>. Each one costs $2 more.`);
      case 'logs': return head('Logs & waste') + this.logs(w);
      case 'crew': return head('Crew') + this.crew(w);
      case 'upgrades': return head('Upgrades', 'Unlocked by what your yard has done, bought with cash.') + this.upgrades(w);
      case 'market': return head('Market') + this.market(w);
      case 'goals': return head('Goals') + this.goals(w);
    }
  }

  private build(w: World) {
    const hasBelts = w.upgrades.includes('conveyors');
    const belt = `<div class="card ${hasBelts ? '' : 'locked'} ${this.g.beltMode ? 'sel' : ''}">
        <div class="row"><span class="title"><i class="chip" style="background:#3a3e43"></i>Conveyor</span><b class="num">${money(BELT_TILE_COST)}/tile</b></div>
        <div class="meta">Carries goods from one station to another with no worker: logs to saws, boards to benches, offcuts to grinders, goods to the dock. Workers step over belts; belts can cross.</div>
        <div class="btns">${hasBelts ? (this.g.beltMode ? btn('Done', 'beltmode:off', true, 'ghost') : btn('Lay conveyors', 'beltmode:on')) : '<span class="why">Requires the Conveyors upgrade (Routing)</span>'}</div>
      </div>`;
    return belt + BUILD_ORDER.map((k) => {
      const d = BUILDINGS[k];
      const unlocked = chapterUnlocked(w, k);
      const sel = this.g.buildKind === k;
      const recipe = d.recipes.length ? d.recipes.map((r) => r.label + ` · ${r.ticks / TPS}s`).join('<br>') : '';
      return `<div class="card ${unlocked ? '' : 'locked'} ${sel ? 'sel' : ''}">
        <div class="row"><span class="title"><i class="chip" style="background:${KIND_COLORS[k]}"></i>${d.name}</span><b class="num">${money(d.cost)}</b></div>
        <div class="meta">${esc(d.blurb)}</div>
        ${recipe ? `<div class="meta" style="margin-top:4px;color:var(--ink-faint)">${recipe}</div>` : ''}
        <div class="btns">${unlocked ? (sel ? btn('Cancel', 'build:cancel', true, 'ghost') : btn('Place', `build:${k}`, w.cash >= d.cost ? true : { ok: false, reason: `Need ${money(d.cost)}` })) : `<span class="why">Unlocks in chapter ${d.chapter}</span>`}</div>
      </div>`;
    }).join('');
  }

  private logs(w: World) {
    const ps = pads(w);
    const sum = (f: (p: (typeof ps)[number]) => number) => ps.reduce((a, p) => a + f(p), 0);
    let s = `<div class="kv"><span>Log pads</span><span>${ps.length}</span>
      <span>Logs on pads</span><span>${sum((p) => total(p.stock))}/${sum((p) => p.capacity)}</span>
      <span>Straight · crooked</span><span>${sum((p) => get(p.stock, 'straight_log'))} · ${sum((p) => get(p.stock, 'crooked_log'))}</span>
      <span>Reserved for trucks</span><span>${sum((p) => p.inbound)}</span></div>
      <div class="meta" style="margin-top:4px">Each pad unloads one truck at a time. ${ps.length < 2 ? 'Build another log pad on the road frontage to unload two at once.' : 'Trucks go to the pad with the most room.'}</div>`;
    s += '<h3>Order a truck</h3>';
    for (const g of ['mixed', 'premium'] as const) {
      const q = quoteFor(w, g);
      s += `<div class="card"><div class="row"><span class="title">${TRUCKS[g].name}</span><b class="num">${money(q.price)}</b></div>
        <div class="meta">${q.straight} straight + ${q.crooked} crooked · arrives in ${secs(q.eta)}</div>
        <div class="meta" style="color:var(--ink-faint)">Straight logs saw into 2 boards; crooked into 1 board + 2 offcuts. Both split into 2 firewood.</div>
        <div class="btns">${btn('Order', `order:${g}`, canOrder(w, g))}</div></div>`;
    }
    const salv = canOrder(w, 'salvage');
    if (salv.ok) s += `<div class="callout"><b>Short on cash?</b> A free salvage load of ${TRUCKS.salvage.logs} crooked logs is available once a day when the yard is empty.<div class="btns">${btn('Request salvage', 'order:salvage')}</div></div>`;
    if (w.trucks.length) {
      s += '<h3>Incoming</h3>' + w.trucks.map((t) => `<div class="meta">${TRUCKS[t.grade].name}: ${t.state === 'enroute' ? (t.arriveTick > w.tick ? `arrives in ${secs(t.arriveTick - w.tick)}` : 'waiting to unload') : t.state}</div>`).join('');
    }
    s += '<h3>Standing order</h3>';
    if (!w.upgrades.includes('standing')) s += `<p class="lead">Buy <b>Standing orders</b> in Upgrades to reorder automatically.</p>`;
    else {
      s += `<div class="card"><div class="row"><span>Reorder when logs on hand ≤ <b class="num">${w.standing.threshold}</b></span>
        <span><button class="btn ghost" data-act="thr:-1">−</button> <button class="btn ghost" data-act="thr:1">+</button></span></div>
        <div class="row" style="margin-top:6px"><select data-chg="sgrade"><option value="mixed" ${w.standing.grade === 'mixed' ? 'selected' : ''}>Mixed load</option><option value="premium" ${w.standing.grade === 'premium' ? 'selected' : ''}>Premium straight</option><option value="alternate" ${w.standing.grade === 'alternate' ? 'selected' : ''}>Alternate mixed / premium</option></select>
        <button class="btn ${w.standing.enabled ? 'on' : 'ghost'}" data-act="standing">${w.standing.enabled ? 'On' : 'Off'}</button></div>
        <div class="meta" style="margin-top:6px">Keeps ${money(nextPayroll(w))} for payroll. On hand now: ${logsOnHand(w)}.</div></div>`;
    }
    if (w.chapter < 2) return s;
    s += '<h3>Waste pickup</h3>';
    s += w.pickup
      ? `<div class="meta">Pickup arrives in ${secs(w.pickup.arriveTick - w.tick)}. It takes only offcuts no worker has claimed.</div>`
      : `<div class="meta">Hauls away every unclaimed offcut in saw bins and scrap bays after 20s.</div><div class="btns">${btn(`Book pickup · ${money(PICKUP_COST)}`, 'pickup', canPickup(w))}</div>`;
    return s;
  }

  private crew(w: World) {
    const n = w.workers.length;
    let s = `<div class="kv"><span>Workers</span><span>${n}</span><span>Wage</span><span>${money(wageFor(n))}/worker/day</span><span>Next payroll</span><span>${money(nextPayroll(w))} in ${secs(ticksToDayEnd(w))}</span></div>
      <div class="meta" style="margin-top:4px">Every worker beyond 3 adds $1/day to everyone's wage. Another hire takes payroll to ${money(payrollFor(n + 1))}/day.</div>`;
    s += `<div class="btns">${btn(`Hire · ${money(hireCost(w.workers.length))}`, 'hire', canHire(w))}</div>`;
    s += '<h3>Crew (last ~2 min)</h3>';
    for (const wk of w.workers) {
      const u = utilShare(wk.util);
      const fr = canFire(w, wk.id);
      s += `<div class="card"><div class="row"><button class="linkish" data-act="selw:${wk.id}">${esc(wk.name)}</button><span class="meta">${esc(describeWorker(w, wk))}</span></div>
        ${utilBar(u, WORKER_UTIL)}
        <div class="row" style="margin-top:6px"><span class="meta">${wk.leaving ? 'Leaving after this haul' : ''}</span>${wk.leaving ? '' : `<button class="btn ghost small" data-act="fire:${wk.id}" ${fr.ok ? '' : `disabled title="${esc((fr as { reason: string }).reason)}"`}>Let go</button>`}</div></div>`;
    }
    s += legend(WORKER_UTIL);
    return s;
  }

  private upgrades(w: World) {
    let s = '';
    const st = topStall(w);
    if (st) {
      s += `<div class="callout"><b>${w.days.length > 1 ? 'Yesterday' : 'Today so far'}:</b> ${esc(st.label)} for ${st.seconds}s.${st.upgrades.length ? ` Could help: ${st.upgrades.map((u) => `<b>${u.name}</b>`).join(', ')}.` : ' Station upgrades in the inspector may help.'}</div>`;
    }
    const branches = [...new Set(UPGRADES.map((u) => u.branch))];
    for (const br of branches) {
      s += `<h3>${br}</h3>`;
      for (const u of UPGRADES.filter((k) => k.branch === br)) {
        const have = w.upgrades.includes(u.id);
        const m = Math.min(u.milestone.target, milestoneProgress(w, u.milestone.stat));
        const r = canUpgrade(w, u.id);
        s += `<div class="card ${have ? 'sel' : ''}"><div class="row"><span class="title">${u.name}</span><b class="num">${have ? 'Installed' : money(u.cost)}</b></div>
          <div class="meta">${esc(u.desc)}</div>
          ${have ? '' : `<div class="bar" title="${Math.floor(m)}/${u.milestone.target} ${u.milestone.label}"><span style="width:${pct(m / u.milestone.target)};background:var(--accent)"></span></div>
          <div class="meta num" style="font-size:11px">${Math.floor(m)}/${u.milestone.target} ${u.milestone.label}${u.prereq ? ` · needs ${UPGRADES.find((k) => k.id === u.prereq)!.name}` : ''}</div>
          <div class="btns">${r.ok ? btn('Buy', `up:${u.id}`) : ''}</div>`}</div>`;
      }
    }
    return s;
  }

  private market(w: World) {
    const d = day(w);
    const products = unlockedProducts(w.chapter).filter((p) => SELLABLE.includes(p));
    let s = `<p class="lead">${seasonOf(d).name}, day ${d}. Spot sells until local demand runs out, then wholesale. The price is taken when the van leaves.</p>`;
    s += `<table class="mk"><thead><tr><th>Product</th><th>Now</th><th>Left</th><th>D${d + 1}</th><th>D${d + 2}</th><th>D${d + 3}</th></tr></thead><tbody>`;
    for (const p of products) {
      const t = w.market.today[p];
      const sp = spotPrice(w, p);
      const left = Math.max(0, t.demand - w.market.soldToday[p]);
      const fc = w.market.forecast.map((f) => f[p]);
      s += `<tr><td>${cap(ITEMS[p].plural)}${t.event ? `<span class="ev">${esc(t.event)}</span>` : ''}</td>
        <td>${money(sp.price)}${sp.wholesale ? `<span class="ev">saturated · floor ${money(saturationFloor(p))}</span>` : ''}</td><td>${left}</td>
        ${fc.map((f, i) => { const prev = i === 0 ? t.price : fc[i - 1].price; return `<td class="${f.price > prev ? 'up' : f.price < prev ? 'down' : ''}">${money(f.price)}${f.event ? `<span class="ev">${esc(f.event)}</span>` : ''}</td>`; }).join('')}</tr>`;
    }
    s += '</tbody></table><div class="meta" style="margin-top:4px">“Left” is today\'s demand at full price. It grows with each chapter and with trusted buyers. Past it, each unit sells a little lower, down to a floor. Forecasts can differ by about 5%.</div>';
    s += '<h3>Sales policy</h3>';
    for (const p of products) {
      const pol = w.policies[p];
      s += `<div class="policy"><span>${cap(ITEMS[p].plural)}</span>
        <select data-chg="pol:${p}" aria-label="${ITEMS[p].plural} policy">
          <option value="sell" ${pol.mode === 'sell' ? 'selected' : ''}>Sell on arrival</option>
          <option value="recipe" ${pol.mode === 'recipe' ? 'selected' : ''}>Hold for recipes</option>
          <option value="floor" ${pol.mode === 'floor' ? 'selected' : ''}>Sell at or above…</option>
        </select>
        ${pol.mode === 'floor' ? `<input type="number" min="0" step="0.5" value="${(pol.floor / 100).toFixed(2)}" data-chg="floor:${p}" aria-label="Floor price in dollars">` : '<span></span>'}</div>`;
      // products that a recipe also uses can be split with an open contract
      const usedBy = BUILD_ORDER.filter((k) => chapterUnlocked(w, k) && BUILDINGS[k].recipes.some((r) => r.inputs[p]));
      if (usedBy.length) {
        const share = pol.recipeShare ?? 0;
        const open = w.contracts.some((c) => c.state === 'active' && c.item === p);
        const tally = w.shareCounts[p];
        s += `<div class="policy share"><span></span>
          <label class="meta" style="display:contents">
            <span class="sub">While a ${ITEMS[p].name} contract is open, send to ${usedBy.map((k) => BUILDINGS[k].name.toLowerCase()).join(', ')}:</span>
            <select data-chg="share:${p}" aria-label="Share of ${ITEMS[p].plural} sent to recipes while a contract is open">
              ${[[0, 'None: contract first'], [0.25, '25%'], [0.5, '50%'], [0.75, '75%']].map(([v, l]) => `<option value="${v}" ${share === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </label></div>
          ${open && tally ? `<div class="meta share-tally">This contract so far: ${tally.contract} to the contract · ${tally.recipe} to recipes</div>` : ''}
          ${share > 0 && open ? `<div class="meta share-tally">The contract fills about ${Math.round((1 / (1 - share)) * 10) / 10}× slower. Watch the deadline.</div>` : ''}`;
      }
    }
    s += `<div class="meta">Priority when a unit qualifies twice: active contracts first (unless you set a recipe share), then recipes (unless “Sell on arrival”), then spot sale.</div>`;
    s += '<h3>Contracts</h3>';
    const active = w.contracts.filter((c) => c.state === 'active');
    const offered = w.contracts.filter((c) => c.state === 'offered');
    if (w.chapter < 2) s += '<p class="lead">Buyers start offering contracts in chapter 2.</p>';
    for (const c of active) {
      const dl = (c.deadlineDay - d) * DAY_TICKS + ticksToDayEnd(w);
      s += `<div class="card sel"><div class="row"><span class="title">${esc(buyerName(c.buyer))}</span><b class="num">${money(c.qty * c.price)}</b></div>
        <div class="meta">${c.delivered}/${units_(c.item, c.qty)} at ${money(c.price)} · due in ${secs(dl)} (end of day ${c.deadlineDay})</div>
        <div class="bar"><span style="width:${pct(c.delivered / c.qty)};background:var(--ok)"></span></div>
        <div class="meta" style="font-size:11px">Shipped ${ITEMS[c.item].plural} go to this contract before spot sale.${(w.policies[c.item].recipeShare ?? 0) > 0 ? ` ${Math.round((w.policies[c.item].recipeShare ?? 0) * 100)}% of ${ITEMS[c.item].plural} go to recipes meanwhile.` : ''}</div></div>`;
    }
    for (const c of offered) {
      const canAcc: Result = active.length >= MAX_ACTIVE_CONTRACTS ? { ok: false, reason: `At most ${MAX_ACTIVE_CONTRACTS} active contracts` } : { ok: true };
      const spot = w.market.today[c.item].price;
      s += `<div class="card"><div class="row"><span class="title">${c.featured ? '★ ' : ''}${esc(buyerName(c.buyer))}${(w.trust[c.buyer] ?? 0) >= 2 ? ' · repeat' : ''}</span><b class="num">${money(c.qty * c.price)}</b></div>
        <div class="meta">${units_(c.item, c.qty)} at ${money(c.price)} each (spot today ${money(spot)}) by end of day ${c.deadlineDay}.</div>
        <div class="meta" style="font-size:11px">Paid in full on fulfillment. If late: delivered units paid at 50% and the buyer trusts you less. Offer expires end of day ${c.offerExpiresDay}.</div>
        <div class="btns">${btn('Accept', `accept:${c.id}`, canAcc)}</div></div>`;
    }
    if (w.chapter >= 2 && !active.length && !offered.length) s += '<p class="lead">No offers right now. New buyers call at the start of each day.</p>';
    return s;
  }

  private goals(w: World) {
    let s = '';
    if (w.chapterFlags.fixture) {
      s += `<p class="lead">Economy fixture: one splitter, one worker, $100, and the Hillside board contract. Play three days with a firewood plan or a lumber plan and compare.</p>`;
    } else if (w.chapterFlags.sandbox) {
      s += `<p class="lead">Campaign complete. Keep running the yard.</p>`;
    } else {
      const ch = chapterDef(w.chapter);
      s += `<div class="kicker" style="font:600 11px var(--display);letter-spacing:.16em;color:var(--ink-faint);text-transform:uppercase">Chapter ${ch.n} of ${CHAPTERS.length}</div><h2 style="color:var(--accent)">${ch.title}</h2><p class="lead">${esc(ch.intro)}</p>`;
      for (const o of ch.objectives) {
        const done = o.done(w);
        s += `<div class="obj ${done ? 'done' : ''}"><span class="box">${done ? '✓' : ''}</span><span class="t">${esc(o.text)}</span>${o.progress && !done ? `<span class="p">${o.progress(w)}</span>` : ''}</div>`;
      }
      if (w.chapter < CHAPTERS.length) s += `<div class="meta" style="margin-top:8px">Next unlocks: ${esc(chapterDef(w.chapter + 1).unlocks)}</div>`;
    }
    s += '<h3>Daily results</h3>';
    const rows = w.days.slice(-5).reverse();
    s += `<table class="mk"><thead><tr><th>Day</th><th>Sales</th><th>Spent</th><th>Wages</th><th>Net</th><th>Units</th></tr></thead><tbody>`;
    for (const r of rows) {
      const net = r.revenue - r.spending - r.wages;
      const units = Object.values(r.shipped).reduce((a, b) => a + (b ?? 0), 0);
      s += `<tr><td>${r.day}</td><td>${money(r.revenue)}</td><td>${money(r.spending)}</td><td>${money(r.wages)}</td><td class="${net >= 0 ? 'up' : 'down'}">${money(net)}</td><td>${units}</td></tr>`;
    }
    s += '</tbody></table>';
    const d0 = w.days[0];
    const crew = w.workers.map((k) => utilShare(k.util));
    const busy = crew.length ? crew.reduce((a, u) => a + (u.hauling ?? 0) + (u.walking ?? 0), 0) / crew.length : 0;
    const machines = Object.values(w.buildings).filter((b) => BUILDINGS[b.kind].recipes.length);
    const idleM = machines.length ? machines.reduce((a, b) => { const u = utilShare(b.util); return a + 1 - (u.working ?? 0); }, 0) / machines.length : 0;
    s += '<h3>Yard metrics</h3>';
    s += `<div class="kv">
      <span>Time to first sale</span><span>${d0 && d0.firstSaleTick >= 0 ? secs(d0.firstSaleTick) : '—'}</span>
      <span>Crew busy (rolling)</span><span>${pct(busy)}</span>
      <span>Machines not working (rolling)</span><span>${pct(idleM)}</span>
      <span>Saw waste-blocked, total</span><span>${secs(w.stats.wasteBlockedTicks)}</span>
      <span>Contracts done · missed</span><span>${w.stats.contractsDone} · ${w.days.reduce((a, r) => a + r.contractsMissed, 0)}</span>
      <span>Units shipped</span><span>${w.stats.shippedUnits}</span></div>`;
    return s;
  }

  // ---------- inspector ----------
  private inspector(w: World): string {
    const sel = this.g.selected;
    if (!sel) return '';
    if (sel.kind === 'belt') {
      const c = w.belts[sel.id];
      if (!c) return '';
      const d = describeBelt(w, c);
      const cap = c.tiles.length * 2;
      return `<button class="close" data-act="desel" aria-label="Close">×</button><h2><i class="chip" style="background:#3a3e43"></i>Conveyor</h2>
        <div class="status ${c.items.length ? 'ok' : 'info'}"><b>${esc(d.from)} → ${esc(d.to)}</b><span>Carries ${esc(d.carries.join(', '))}. Loads one item a second when the destination has room and your sales policy allows it.</span></div>
        <div class="kv"><span>Length</span><span>${c.tiles.length} tiles</span><span>On the belt</span><span>${c.items.length}/${cap}</span><span>Delivered</span><span>${c.carried}</span></div>
        <h3>Remove</h3><div class="meta">Anything on it is delivered right away. Refund ${money(Math.floor(c.cost / 2))}.</div><div class="btns">${btn('Remove conveyor', `rmbelt:${c.id}`, true, 'danger')}</div>`;
    }
    if (sel.kind === 'worker') {
      const wk = w.workers.find((k) => k.id === sel.id);
      if (!wk) return '';
      return `<button class="close" data-act="desel" aria-label="Close">×</button><h2>${esc(wk.name)}</h2>
        <div class="status ${wk.blockedReason ? 'bad' : wk.job ? 'ok' : 'info'}"><b>${esc(describeWorker(w, wk))}</b>${wk.blockedReason ? `<span>${esc(wk.blockedReason)}</span>` : ''}</div>
        <h3>Last ~2 min</h3>${utilBar(utilShare(wk.util), WORKER_UTIL)}${legend(WORKER_UTIL)}
        <h3>Employment</h3>${wk.leaving ? '<div class="meta">Leaving after this haul. Wages stop when they go.</div>' : `<div class="meta">Wages ${money(wageFor(w.workers.length))}/day. Letting someone go is free; they finish what they're carrying first.</div><div class="btns">${btn('Let go', `fire:${wk.id}`, canFire(w, wk.id), 'ghost')}</div>`}`;
    }
    const b = w.buildings[sel.id];
    if (!b) return '';
    const def = BUILDINGS[b.kind];
    const dg = diagnose(w, b);
    const shape = { ok: '●', warn: '▲', bad: '■', info: '◆' }[dg.tone];
    let s = `<button class="close" data-act="desel" aria-label="Close">×</button>
      <h2><i class="chip" style="background:${KIND_COLORS[b.kind]}"></i>${def.name}</h2>
      <div class="status ${dg.tone}"><span class="shape" aria-hidden="true">${shape}</span><b>${esc(dg.title)}</b><span>${esc(dg.hint)}</span>
      ${b.cycle ? `<div class="bar"><span style="width:${pct(1 - b.cycle.left / b.cycle.total)};background:var(--ok)"></span></div>` : ''}</div>`;
    s += '<div class="buffers">';
    for (const bd of def.buffers) {
      const x = buf(w, b, bd.key)!;
      const n = total(x.stock);
      const contents = (Object.keys(x.stock) as ItemId[]).map((i) => `${x.stock[i]} ${ITEMS[i].plural}`).join(', ') || 'empty';
      s += `<div class="bf"><span>${bd.label}</span><span class="num">${n}/${x.capacity}${x.inbound ? ` +${x.inbound}` : ''}</span>
        <div class="bar" title="stock ${n}, inbound ${x.inbound}"><span style="width:${pct((n - total(x.claimed)) / x.capacity)};background:${bd.key === 'waste' ? '#9b8f7e' : 'var(--accent)'}"></span><span style="width:${pct(total(x.claimed) / x.capacity)};background:#9be7ff"></span><span style="width:${pct(x.inbound / x.capacity)};background:repeating-linear-gradient(45deg,#ffffff55 0 3px,transparent 3px 6px)"></span></div>
        <span class="meta" style="grid-column:1/-1">${esc(contents)}${total(x.claimed) ? ` · ${total(x.claimed)} claimed` : ''}</span></div>`;
    }
    s += '</div>';
    const belts = beltsOf(w, b.id);
    if (belts.length) {
      s += `<h3>Conveyors</h3>` + belts.map((c) => { const d = describeBelt(w, c); return `<button class="linkish meta" data-act="selbelt:${c.id}" style="display:block;margin:2px 0">${c.src === b.id ? '→ ' + esc(d.to) : '← ' + esc(d.from)} · ${c.items.length} on belt · ${c.carried} delivered</button>`; }).join('');
    }
    if (def.recipes.length) {
      s += `<h3>Last ~2 min</h3>${utilBar(utilShare(b.util), MACHINE_UTIL)}${legend(MACHINE_UTIL)}`;
    }
    if (b.kind === 'receiving') {
      s += `<div class="btns">${btn('Order logs…', 'tool:logs')}</div>`;
    } else if (b.kind === 'shipping') {
      s += '<h3>Prices now</h3><div class="kv">';
      for (const p of unlockedProducts(w.chapter)) { const sp = spotPrice(w, p); s += `<span>${cap(ITEMS[p].plural)}</span><span>${money(sp.price)}${sp.wholesale ? ' (wholesale)' : ''}</span>`; }
      s += `</div><div class="btns">${btn('Market…', 'tool:market', true, 'ghost')}</div>`;
    }
    if (def.buildable && !isFixedDock(b) && canUndo(w, b.id).ok) {
      const left = UNDO_TICKS - (w.tick - (b.placedTick ?? 0));
      s += `<div class="callout">Just placed. <b>Undo</b> for a full ${money(b.cost)} refund for ${secs(left)} more, until it's used. <span class="meta">⌘/Ctrl+Z</span><div class="btns">${btn('Undo placement', `undo:${b.id}`)}</div></div>`;
    }
    if (def.buildable && !isFixedDock(b)) {
      s += '<h3>Controls</h3><div class="btns">';
      s += `<button class="btn ${b.priority ? 'on' : 'ghost'}" data-act="prio:${b.id}" title="Workers serve this station first">★ Priority</button>`;
      if (def.recipes.length) s += `<button class="btn ${b.paused ? 'on' : 'ghost'}" data-act="pause:${b.id}" title="P">❚❚ ${b.paused ? 'Paused' : 'Pause'}</button>`;
      if (!b.removing) s += `<button class="btn ghost" data-act="move:${b.id}" title="Move with a crane for ${money(MOVE_COST)}. Stock and jobs move with it.">✥ Move · ${money(MOVE_COST)}</button>`;
      if (!DOCK_KINDS.includes(b.kind)) {
        const rr = canRotate(w, b.id);
        s += `<button class="btn ghost" data-act="rot:${b.id}" ${rr.ok ? '' : `disabled title="${esc((rr as { reason: string }).reason)}"`}>⟳ Rotate</button>`;
      }
      s += '</div>';
      if (def.feedModes) {
        const labels: Record<FeedMode, string> = { offcuts: 'Offcuts only', both: 'Offcuts, then crooked logs', logs: 'Crooked logs only' };
        s += `<div class="policy" style="margin-top:8px"><span>Feed</span><select data-chg="feed:${b.id}">${def.feedModes.map((m) => `<option value="${m}" ${b.feed === m ? 'selected' : ''}>${labels[m]}</option>`).join('')}</select><span></span></div>`;
      }
      if (def.stationUpgrades.length) {
        s += `<h3>Station upgrades</h3>`;
        if (b.cycles < STATION_UPGRADE_MIN_CYCLES) s += `<div class="meta">Available after ${STATION_UPGRADE_MIN_CYCLES} cycles (${b.cycles}/${STATION_UPGRADE_MIN_CYCLES}).</div>`;
        else for (const up of def.stationUpgrades) {
          const u = STATION_UPGRADES[up];
          const have = b.upgrades.includes(up);
          s += `<div class="card ${have ? 'sel' : ''}"><div class="row"><span class="title">${u.name}</span><b class="num">${have ? 'Installed' : money(u.cost)}</b></div><div class="meta">${esc(u.desc)}</div>
            ${have ? '' : `<div class="btns">${btn('Buy', `sup:${b.id}:${up}`, canStationUpgrade(w, b.id, up as StationUpgradeId))}</div>`}</div>`;
        }
      }
      s += '<h3>Remove</h3>';
      if (b.removing) s += `<div class="meta">Workers are emptying it. ${btn('Keep it', `unremove:${b.id}`, true, 'ghost')}</div>`;
      else if (this.g.confirmRemove === b.id) {
        const held = Object.values(b.buffers).reduce((a, id) => a + total(w.bufferList[id].stock), 0);
        s += `<div class="callout">Workers will move ${held} unit${held === 1 ? '' : 's'} out first and finish any running job. Inbound deliveries complete, then it's removed for a ${money(Math.floor(b.cost / 2))} refund.
          <div class="btns">${btn('Confirm removal', `remove:${b.id}`, canRemove(w, b.id), 'danger')} ${btn('Cancel', 'unconfirm', true, 'ghost')}</div></div>`;
      } else s += `<div class="btns">${btn(`Remove for ${money(Math.floor(b.cost / 2))}…`, `confirm:${b.id}`, true, 'ghost')}</div>`;
    }
    return s;
  }

  // ---------- events ----------
  private onClick(e: Event) {
    const el = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    if (!el || (el as HTMLButtonElement).disabled) return;
    const [a, b, c] = el.dataset.act!.split(':');
    const g = this.g;
    const run = (cmd: Command) => g.issue(cmd);
    switch (a) {
      case 'speed': { const s = Number(b); if (s === 0) g.togglePause(); else g.setSpeed(s); break; }
      case 'menu': g.menu(); break;
      case 'tool': g.setTool(b === 'close' ? null : b === g.tool ? null : (b as Tool)); break;
      case 'build': if (b === 'cancel') g.startBuild(''); else g.startBuild(b); break;
      case 'order': run({ t: 'orderTruck', grade: b as 'mixed' }); break;
      case 'pickup': run({ t: 'pickup' }); break;
      case 'hire': run({ t: 'hire' }); break;
      case 'up': run({ t: 'upgrade', id: b as UpgradeId }); break;
      case 'sup': run({ t: 'stationUpgrade', id: b, upgrade: c as StationUpgradeId }); break;
      case 'accept': run({ t: 'accept', id: b }); break;
      case 'prio': run({ t: 'priority', id: b, on: !g.w.buildings[b].priority }); break;
      case 'pause': run({ t: 'pause', id: b, on: !g.w.buildings[b].paused }); break;
      case 'rot': run({ t: 'rotate', id: b }); break;
      case 'confirm': g.confirmRemove = b; break;
      case 'unconfirm': g.confirmRemove = null; break;
      case 'remove': run({ t: 'remove', id: b }); g.confirmRemove = null; break;
      case 'unremove': run({ t: 'cancelRemove', id: b }); break;
      case 'desel': g.select(null); break;
      case 'fire': run({ t: 'fire', id: b }); break;
      case 'undo': if (run({ t: 'undo', id: b }).ok) g.select(null); break;
      case 'move': g.startMove(b); break;
      case 'beltmode': g.startBelt(b === 'on'); break;
      case 'selbelt': g.select({ kind: 'belt', id: b }); break;
      case 'rmbelt': if (run({ t: 'removeBelt', id: b }).ok) g.select(null); break;
      case 'selb': g.select({ kind: 'building', id: b }); { const bb = g.w.buildings[b]; if (bb) g.centerOn(bb.x + 0.5, bb.y + 0.5); } break;
      case 'dismiss': if (!g.w.coach.dismissed.includes(b)) g.w.coach.dismissed.push(b); break;
      case 'closereport': this.reportUntil = 0; break;
      case 'selw': { g.select({ kind: 'worker', id: b }); break; }
      case 'standing': run({ t: 'standing', enabled: !g.w.standing.enabled }); break;
      case 'thr': run({ t: 'standing', enabled: g.w.standing.enabled, threshold: g.w.standing.threshold + Number(b) }); break;
    }
    this.cache.clear();
    this.update();
  }

  private onChange(e: Event) {
    const el = e.target as HTMLSelectElement | HTMLInputElement;
    const key = el.dataset.chg;
    if (!key) return;
    const [a, b] = key.split(':');
    const g = this.g;
    if (a === 'pol') g.issue({ t: 'policy', item: b as SellableId, mode: el.value as 'sell', floor: g.w.policies[b as SellableId].floor || spotPrice(g.w, b as SellableId).price });
    if (a === 'floor') g.issue({ t: 'policy', item: b as SellableId, mode: 'floor', floor: Math.round(Number(el.value) * 100) });
    if (a === 'feed') g.issue({ t: 'feed', id: b, feed: el.value as FeedMode });
    if (a === 'share') g.issue({ t: 'recipeShare', item: b as SellableId, share: Number(el.value) });
    if (a === 'sgrade') g.issue({ t: 'standing', enabled: g.w.standing.enabled, grade: el.value as 'mixed' | 'premium' | 'alternate' });
    el.blur();
    this.cache.clear();
    this.update();
  }
}

const STALL_LABELS = Object.fromEntries(BOTTLENECK_CHOICES.map((c) => [c.id, c.label])) as Record<StallCause, string>;

const WORKER_UTIL = [['hauling', 'Hauling', '#ffd166'], ['walking', 'Walking empty', '#9be7ff'], ['blocked', 'Blocked', '#ff6b5e'], ['idle', 'Idle', '#5a5045']] as const;
const MACHINE_UTIL = [['working', 'Processing', '#8fd17a'], ['starved', 'Starved', '#cfc6b4'], ['output_blocked', 'Output full', '#f0a020'], ['waste_blocked', 'Waste full', '#ff6b5e'], ['paused', 'Paused', '#8fa3b8']] as const;

function utilBar(u: Record<string, number>, keys: readonly (readonly [string, string, string])[]) {
  return `<div class="bar" style="height:10px">${keys.map(([k, l, c]) => `<span title="${l} ${pct(u[k] ?? 0)}" style="width:${pct(u[k] ?? 0)};background:${c}"></span>`).join('')}</div>`;
}
function legend(keys: readonly (readonly [string, string, string])[]) {
  return `<div class="legend">${keys.map(([, l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>`;
}

export function describeWorker(w: World, wk: World['workers'][number]): string {
  const j = wk.job;
  if (!j) return 'Idle';
  const name = (bid: string) => { const b = w.bufferList[bid]; return b ? BUILDINGS[w.buildings[b.building].kind].name : '?'; };
  const what = `${j.qty} ${j.qty === 1 ? ITEMS[j.item].name : ITEMS[j.item].plural}`;
  if (wk.cargo) return `Carrying ${what} → ${name(j.dst)}`;
  return `Fetching ${what} from ${name(j.src)}`;
}

export function moveTip(w: World, id: string, x: number, y: number, rot: number) {
  const b = w.buildings[id];
  const r = canMove(w, id, x, y, rot);
  return `<b>Move ${BUILDINGS[b.kind].name} · ${money(MOVE_COST)}</b>${r.ok ? '<span class="ok">Click or Enter to move · R rotates · Esc cancels</span>' : `<span class="bad">${esc(r.reason)}</span>`}`;
}

export function placementTip(w: World, kind: string, x: number, y: number, rot: number) {
  const r = canPlace(w, kind as Building['kind'], x, y, rot);
  const d = BUILDINGS[kind as Building['kind']];
  return `<b>${d.name} · ${money(d.cost)}</b>${r.ok ? '<span class="ok">Click or Enter to place · R rotates</span>' : `<span class="bad">${esc(r.reason)}</span>`}`;
}

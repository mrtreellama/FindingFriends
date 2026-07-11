"use strict";

/* ============================================================
 * Rules module — Appendix A is the single source of truth.
 * ============================================================ */

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];

const SUITS = [
  { id: "spades",   sym: "♠", red: false, label: "Spades" },
  { id: "hearts",   sym: "♥", red: true,  label: "Hearts" },
  { id: "clubs",    sym: "♣", red: false, label: "Clubs" },
  { id: "diamonds", sym: "♦", red: true,  label: "Diamonds" },
  { id: "nt",       sym: "NT", red: false, label: "No trump" },
];
const FRIEND_SUITS = SUITS.filter((s) => s.id !== "nt");
const ORDINALS = ["1st", "2nd", "3rd"]; // 3 decks → up to 3 copies of a card
const TOTAL_POINTS = 300;               // 3 decks × 100 points

// Defender final points → outcome + level delta (inclusive bands, ≥300 = top band)
function bandForPoints(p) {
  if (p === 0)   return { outcome: "declaring", delta: 3 };
  if (p <= 59)   return { outcome: "declaring", delta: 2 };
  if (p <= 119)  return { outcome: "declaring", delta: 1 };
  if (p <= 179)  return { outcome: "tie",       delta: 0 };
  if (p <= 239)  return { outcome: "defending", delta: 1 };
  if (p <= 299)  return { outcome: "defending", delta: 2 };
  return { outcome: "defending", delta: 3 };
}

function friendsForPlayerCount(count) {
  return count === 6 ? 2 : 1;
}

// A is the ceiling: wins past A leave the player at A. The starting rank
// is the floor, so manual adjustments can't drop a player below it.
function advanceLevel(level, delta, floorRank) {
  const i = RANKS.indexOf(level);
  const floor = floorRank ? RANKS.indexOf(floorRank) : 0;
  return RANKS[Math.max(floor, Math.min(i + delta, RANKS.length - 1))];
}

/* ============================================================
 * Storage — localStorage, one index + one key per game.
 * ============================================================ */

const LS_INDEX = "ff.index";
const gameKey = (id) => "ff.game." + id;

function loadIndex() {
  try { return JSON.parse(localStorage.getItem(LS_INDEX)) || []; }
  catch { return []; }
}
function saveIndex(idx) { localStorage.setItem(LS_INDEX, JSON.stringify(idx)); }

function loadGame(id) {
  try { return normalizeGame(JSON.parse(localStorage.getItem(gameKey(id)))); }
  catch { return null; }
}

// Fill in fields added after a game was first saved (forward-compat).
function normalizeGame(g) {
  if (!g) return g;
  if (!Array.isArray(g.adjustments)) g.adjustments = [];
  // Old single-change adjustments → batch shape { at, changes: [...] }
  g.adjustments = g.adjustments.map((a) =>
    a.changes ? a : { at: a.at || 0, changes: [{ playerId: a.playerId, from: a.from, to: a.to, delta: a.delta }] });
  return g;
}

function saveGame(g) {
  localStorage.setItem(gameKey(g.id), JSON.stringify(g));
  const idx = loadIndex();
  const meta = {
    id: g.id,
    createdAt: g.createdAt,
    updatedAt: Date.now(),
    status: g.status,
    playerCount: g.settings.playerCount,
    players: g.players.map((p) => p.name),
    roundsPlayed: g.rounds.filter((r) => r.winningSide !== null).length,
  };
  const i = idx.findIndex((m) => m.id === g.id);
  if (i >= 0) idx[i] = meta; else idx.unshift(meta);
  saveIndex(idx);
}

function removeGame(id) {
  localStorage.removeItem(gameKey(id));
  saveIndex(loadIndex().filter((m) => m.id !== id));
}

function newId() {
  return "g-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

/* ============================================================
 * App state
 * ============================================================ */

let route = "home";        // "home" | "setup" | "game"
let tab = "round";         // "round" | "standings" | "history"
let current = null;        // loaded Game object
let setupDraft = null;     // { count, names[], rank }
let startDraft = null;     // { declarerId, trumpSuit, friends[] }
let revealIdx = null;      // index of friend chip whose picker is open
let sheet = null;          // close-round sheet: { points, delta, deltaTouched, nextDeclarerId }
let standingsEdit = false;  // whether the Standings tab is in level-adjust mode
let adjustDraft = null;     // staged { playerId: level } while adjusting; committed as one batch

/* ============================================================
 * Helpers
 * ============================================================ */

const $ = (sel) => document.querySelector(sel);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function suitById(id) { return SUITS.find((s) => s.id === id); }

function suitHtml(id) {
  const s = suitById(id);
  if (!s) return "";
  return `<span class="${s.red ? "suit-red" : ""}">${s.sym}</span>`;
}

function cardHtml(f) {
  return `${ORDINALS[f.ordinal - 1]} ${esc(f.rank)}${suitHtml(f.suit)}`;
}

function playerById(g, id) { return g.players.find((p) => p.id === id); }
function playerName(g, id) {
  const p = playerById(g, id);
  return p ? p.name : "?";
}

function openRound(g) {
  const r = g.rounds[g.rounds.length - 1];
  return r && r.winningSide === null ? r : null;
}

// Declaring side = declarer + revealed friends (deduped)
function declaringSideIds(r) {
  const ids = [r.declarerId];
  for (const pid of r.revealedFriends) {
    if (pid && !ids.includes(pid)) ids.push(pid);
  }
  return ids;
}

function fmtDate(ts) {
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function download(filename, text) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ============================================================
 * Rendering
 * ============================================================ */

function render() {
  const app = $("#app");
  if (route === "home") app.innerHTML = renderHome();
  else if (route === "setup") app.innerHTML = renderSetup();
  else if (route === "game") app.innerHTML = renderGame();
  renderSheet();
}

/* ---------- Home ---------- */

function renderHome() {
  const idx = loadIndex();
  const active = idx.filter((m) => m.status === "active");
  const ended = idx.filter((m) => m.status === "ended");

  const card = (m) => `
    <div class="game-card">
      <div class="info">
        <div class="name">${fmtDate(m.createdAt)} · ${m.playerCount} players</div>
        <div class="muted small">${esc(m.players.join(", "))}</div>
        <div class="muted small">${m.roundsPlayed} round${m.roundsPlayed === 1 ? "" : "s"} played</div>
      </div>
      <div class="actions">
        <button class="btn" data-action="open-game" data-id="${m.id}">${m.status === "active" ? "Resume" : "View"}</button>
        <button class="btn icon ghost" data-action="export-game" data-id="${m.id}" title="Export JSON">⬇</button>
        <button class="btn icon ghost" data-action="delete-game" data-id="${m.id}" title="Delete">✕</button>
      </div>
    </div>`;

  return `
    <header class="app-header">
      <h1>Finding Friends</h1>
      <p class="sub">找朋友 · score tracker</p>
    </header>
    <div class="stack">
      <button class="btn primary big" data-action="new-game">＋ New game</button>
      <button class="btn ghost block" data-action="import">Import game (JSON)</button>
      <h2>Active games</h2>
      ${active.length ? active.map(card).join("") : `<div class="empty">No active game — start one!</div>`}
      <h2>Finished games</h2>
      ${ended.length ? ended.map(card).join("") : `<div class="empty">Nothing here yet.</div>`}
    </div>`;
}

/* ---------- New game setup ---------- */

function renderSetup() {
  const d = setupDraft;
  const nameInputs = [];
  for (let i = 0; i < d.count; i++) {
    nameInputs.push(`
      <input type="text" data-field="name" data-idx="${i}" placeholder="Player ${i + 1}"
             value="${esc(d.names[i] || "")}" autocomplete="off" enterkeyhint="next">`);
  }
  return `
    <div class="game-header">
      <button class="btn icon ghost" data-action="back-home">←</button>
      <div class="titles"><div class="g-title">New game</div></div>
    </div>
    <h3>Players</h3>
    <div class="chips">
      <button class="chip ${d.count === 5 ? "selected" : ""}" data-action="set-count" data-count="5">5 players · 1 friend</button>
      <button class="chip ${d.count === 6 ? "selected" : ""}" data-action="set-count" data-count="6">6 players · 2 friends</button>
    </div>
    <h3>Names</h3>
    <div class="stack">${nameInputs.join("")}</div>
    <h3>Starting rank</h3>
    <div class="rank-grid">
      ${RANKS.map((r) => `<button class="chip ${d.rank === r ? "selected" : ""}" data-action="set-rank" data-rank="${r}">${r}</button>`).join("")}
    </div>
    <p class="muted small">3 decks · ${TOTAL_POINTS} points · everyone starts at ${d.rank}.</p>
    <div class="stack" style="margin-top:16px">
      <button class="btn primary big" data-action="create-game">Start game</button>
    </div>`;
}

function createGameFromDraft() {
  const d = setupDraft;
  const now = Date.now();
  const players = [];
  for (let i = 0; i < d.count; i++) {
    players.push({
      id: "p" + (i + 1),
      name: (d.names[i] || "").trim() || `Player ${i + 1}`,
      level: d.rank,
    });
  }
  const g = {
    id: newId(),
    createdAt: now,
    settings: {
      playerCount: d.count,
      deckCount: 3,
      startingRank: d.rank,
      friendsPerRound: friendsForPlayerCount(d.count),
      levelMode: "perPlayer",
    },
    players,
    rounds: [],
    adjustments: [],
    nextDeclarerId: null,
    status: "active",
  };
  saveGame(g);
  current = g;
  route = "game";
  tab = "round";
  startDraft = null;
  render();
}

/* ---------- Game shell ---------- */

function renderGame() {
  const g = current;
  const roundNum = g.rounds.filter((r) => r.winningSide !== null).length + (openRound(g) ? 1 : 0);
  const sub = g.status === "ended"
    ? "Finished"
    : openRound(g) ? `Round ${roundNum} in progress` : `${roundNum} round${roundNum === 1 ? "" : "s"} played`;

  let body = "";
  if (tab === "round") body = renderRoundTab();
  else if (tab === "standings") body = renderStandingsTab();
  else body = renderHistoryTab();

  return `
    <div class="game-header">
      <button class="btn icon ghost" data-action="back-home">←</button>
      <div class="titles">
        <div class="g-title">${fmtDate(g.createdAt)} · ${g.settings.playerCount} players</div>
        <div class="muted small">${sub}</div>
      </div>
      <button class="btn icon ghost" data-action="export-current" title="Export JSON">⬇</button>
    </div>
    ${body}
    <nav class="tabbar">
      <button class="${tab === "round" ? "active" : ""}" data-action="tab" data-tab="round">Round</button>
      <button class="${tab === "standings" ? "active" : ""}" data-action="tab" data-tab="standings">Standings</button>
      <button class="${tab === "history" ? "active" : ""}" data-action="tab" data-tab="history">History</button>
    </nav>`;
}

/* ---------- Round tab ---------- */

function renderRoundTab() {
  const g = current;
  if (g.status === "ended") {
    return `<div class="panel"><b>Game ended.</b><br><span class="muted">Final standings are in the Standings tab. History has every round.</span></div>`;
  }
  const r = openRound(g);
  return r ? renderLiveRound(r) : renderStartForm();
}

function ensureStartDraft() {
  const g = current;
  if (!startDraft) {
    startDraft = {
      declarerId: g.nextDeclarerId || null,
      trumpSuit: null,
      friends: [],
    };
    for (let i = 0; i < g.settings.friendsPerRound; i++) {
      startDraft.friends.push({ rank: "A", suit: FRIEND_SUITS[i % FRIEND_SUITS.length].id, ordinal: 1 });
    }
  }
  return startDraft;
}

function renderStartForm() {
  const g = current;
  const d = ensureStartDraft();
  const n = g.rounds.filter((r) => r.winningSide !== null).length + 1;
  const declarer = d.declarerId ? playerById(g, d.declarerId) : null;

  const friendForms = d.friends.map((f, i) => `
    <div class="friend-form">
      <select data-field="friend" data-idx="${i}" data-part="ordinal" aria-label="Occurrence">
        ${ORDINALS.map((o, oi) => `<option value="${oi + 1}" ${f.ordinal === oi + 1 ? "selected" : ""}>${o}</option>`).join("")}
      </select>
      <select data-field="friend" data-idx="${i}" data-part="rank" aria-label="Rank">
        ${RANKS.map((rk) => `<option value="${rk}" ${f.rank === rk ? "selected" : ""}>${rk}</option>`).join("")}
      </select>
      <select data-field="friend" data-idx="${i}" data-part="suit" aria-label="Suit">
        ${FRIEND_SUITS.map((s) => `<option value="${s.id}" ${f.suit === s.id ? "selected" : ""}>${s.sym} ${s.label}</option>`).join("")}
      </select>
    </div>`).join("");

  return `
    <h2>Start round ${n}</h2>
    <h3>Declarer</h3>
    <div class="chips">
      ${g.players.map((p) => `
        <button class="chip ${d.declarerId === p.id ? "selected" : ""}" data-action="pick-declarer" data-pid="${p.id}">
          ${esc(p.name)} · ${p.level}
        </button>`).join("")}
    </div>
    <h3>Trump suit</h3>
    <div class="suit-row">
      ${SUITS.map((s) => `
        <button class="chip ${s.id === "nt" ? "nt" : ""} ${d.trumpSuit === s.id ? "selected" : ""}"
                data-action="pick-trump" data-suit="${s.id}" title="${s.label}">
          ${s.id === "nt" ? "NT" : `<span class="${s.red ? "suit-red" : ""}">${s.sym}</span>`}
        </button>`).join("")}
    </div>
    <p class="muted small">${declarer
      ? `Trump rank: <b>${declarer.level}</b> (${esc(declarer.name)}'s level)`
      : "Trump rank auto-fills from the declarer's level."}</p>
    <h3>Called friend${d.friends.length > 1 ? "s" : ""}</h3>
    ${friendForms}
    <div class="stack" style="margin-top:16px">
      <button class="btn primary big" data-action="start-round" ${d.declarerId && d.trumpSuit ? "" : "disabled"}>Start round</button>
    </div>`;
}

function startRound() {
  const g = current;
  const d = startDraft;
  if (!d || !d.declarerId || !d.trumpSuit) return;
  const declarer = playerById(g, d.declarerId);
  g.rounds.push({
    index: g.rounds.length + 1,
    declarerId: d.declarerId,
    trumpSuit: d.trumpSuit,
    trumpRank: declarer.level, // snapshot at round start
    calledFriends: d.friends.map((f) => ({ ...f, ordinal: Number(f.ordinal) })),
    revealedFriends: d.friends.map(() => null),
    defenderPoints: null,
    winningSide: null,
    levelDeltas: {},
    notes: "",
    startedAt: Date.now(),
    closedAt: null,
  });
  startDraft = null;
  revealIdx = null;
  saveGame(g);
  render();
}

function renderLiveRound(r) {
  const g = current;
  const declSide = declaringSideIds(r);
  const defenders = g.players.filter((p) => !declSide.includes(p.id));
  const unrevealed = r.revealedFriends.filter((x) => x === null).length;

  const friendChips = r.calledFriends.map((f, i) => {
    const revealedBy = r.revealedFriends[i];
    let picker = "";
    if (revealIdx === i) {
      picker = `
        <div class="reveal-picker">
          <div class="muted small" style="margin-bottom:8px">Who played ${cardHtml(f)}?</div>
          <div class="chips">
            ${g.players.filter((p) => p.id !== r.declarerId).map((p) => `
              <button class="chip" data-action="reveal-friend" data-idx="${i}" data-pid="${p.id}">${esc(p.name)}</button>`).join("")}
            ${revealedBy ? `<button class="chip" data-action="clear-reveal" data-idx="${i}">Clear</button>` : ""}
            <button class="chip" data-action="cancel-reveal">Cancel</button>
          </div>
        </div>`;
    }
    return `
      <button class="friend-chip ${revealedBy ? "revealed" : ""}" data-action="toggle-reveal" data-idx="${i}">
        <span class="card-name">${cardHtml(f)}</span>
        <span class="status">${revealedBy ? "→ " + esc(playerName(g, revealedBy)) : "tap to reveal"}</span>
      </button>
      ${picker}`;
  }).join("");

  return `
    <div class="panel trump-banner">
      <div class="who">
        <div class="muted small">Declarer</div>
        <div class="name">${esc(playerName(g, r.declarerId))}</div>
      </div>
      <div class="trump-big">${esc(r.trumpRank)}${r.trumpSuit === "nt" ? " NT" : suitHtml(r.trumpSuit)}</div>
    </div>
    <h3>Friends</h3>
    <div class="stack">${friendChips}</div>
    <div class="sides">
      <div class="side declaring">
        <h4>Declaring</h4>
        <ul>${declSide.map((id) => `<li class="${id === r.declarerId ? "declarer-tag" : ""}">${esc(playerName(g, id))}</li>`).join("")}</ul>
      </div>
      <div class="side">
        <h4>Opponents${unrevealed ? " *" : ""}</h4>
        <ul>${defenders.map((p) => `<li>${esc(p.name)}</li>`).join("")}</ul>
      </div>
    </div>
    ${unrevealed ? `<p class="muted small">* ${unrevealed} friend card${unrevealed > 1 ? "s" : ""} not yet revealed — hidden friends may be here.</p>` : ""}
    <div class="stack" style="margin-top:16px">
      <button class="btn primary big" data-action="open-close-sheet">Close round</button>
      <button class="btn ghost danger" data-action="discard-round">Discard this round</button>
    </div>`;
}

/* ---------- Close-round sheet ---------- */

function renderSheet() {
  const root = $("#sheet-root");
  if (!sheet || !current) { root.innerHTML = ""; return; }
  const r = openRound(current);
  if (!r) { sheet = null; root.innerHTML = ""; return; }

  root.innerHTML = `
    <div class="backdrop" data-action="cancel-sheet"></div>
    <div class="sheet">
      <h2>Close round</h2>
      <label class="field" for="pts-input">Opponents' final points (0–${TOTAL_POINTS})</label>
      <input type="number" id="pts-input" data-field="points" inputmode="numeric" step="5" min="0" max="${TOTAL_POINTS}"
             value="${sheet.points === null ? "" : sheet.points}" placeholder="e.g. 65">
      <div id="sheet-dynamic">${renderSheetDynamic(r)}</div>
    </div>`;
  if (sheet.points === null) $("#pts-input").focus();
}

function renderSheetDynamic(r) {
  const g = current;
  const pts = sheet.points;
  const valid = pts !== null && Number.isFinite(pts) && pts >= 0 && pts <= TOTAL_POINTS;

  if (!valid) {
    return `
      ${pts !== null && pts > TOTAL_POINTS ? `<div class="warn">Points can't exceed ${TOTAL_POINTS}.</div>` : ""}
      <p class="muted">Enter the opponents' point total to see the outcome.</p>
      <div class="row" style="margin-top:14px">
        <button class="btn ghost" data-action="cancel-sheet">Cancel</button>
        <button class="btn primary" disabled>Confirm</button>
      </div>`;
  }

  const band = bandForPoints(pts);
  const delta = sheet.deltaTouched ? sheet.delta : band.delta;
  const declSide = declaringSideIds(r);
  const unrevealed = r.revealedFriends.filter((x) => x === null).length;

  let winners = [];
  if (band.outcome === "declaring") winners = g.players.filter((p) => declSide.includes(p.id));
  else if (band.outcome === "defending") winners = g.players.filter((p) => !declSide.includes(p.id));

  let outcomeText, outcomeClass;
  if (band.outcome === "declaring") { outcomeText = "Declaring side wins"; outcomeClass = "declaring"; }
  else if (band.outcome === "defending") { outcomeText = "Opponents win"; outcomeClass = "defending"; }
  else { outcomeText = "Tie — no one advances"; outcomeClass = "tie"; }

  // Next-declarer candidates: winning side; on a tie anyone (default current declarer)
  const candidates = band.outcome === "tie" ? g.players : winners;
  let nextId = sheet.nextDeclarerId;
  if (band.outcome === "tie" && !nextId) nextId = r.declarerId;
  if (nextId && !candidates.some((p) => p.id === nextId)) nextId = null;

  const deltaEditor = band.outcome === "tie" ? "" : `
    <label class="field" for="delta-input">Level change for winners (edit if needed)</label>
    <input type="number" id="delta-input" data-field="delta" inputmode="numeric" min="0" max="12" value="${delta}">
    <p class="muted small">Advances: ${winners.map((p) => `${esc(p.name)} ${p.level} → ${advanceLevel(p.level, delta)}`).join(" · ") || "—"}</p>`;

  return `
    <div class="outcome-line ${outcomeClass}">${outcomeText}${band.outcome !== "tie" ? ` · +${band.delta}` : ""}</div>
    ${unrevealed && band.outcome !== "tie" ? `<div class="warn">${unrevealed} friend card${unrevealed > 1 ? "s" : ""} never revealed — sides may be wrong. Reveal them before closing if you know who played them.</div>` : ""}
    ${deltaEditor}
    <h3>Next declarer${band.outcome === "tie" ? " (tie — anyone)" : " (winning side)"}</h3>
    <div class="chips">
      ${candidates.map((p) => `
        <button class="chip ${nextId === p.id ? "selected" : ""}" data-action="pick-next" data-pid="${p.id}">${esc(p.name)}</button>`).join("")}
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn ghost" data-action="cancel-sheet">Cancel</button>
      <button class="btn primary" data-action="confirm-close" ${nextId ? "" : "disabled"}>Confirm</button>
    </div>`;
}

function refreshSheetDynamic() {
  const r = current && openRound(current);
  const dyn = $("#sheet-dynamic");
  if (r && dyn) dyn.innerHTML = renderSheetDynamic(r);
}

function confirmCloseRound() {
  const g = current;
  const r = openRound(g);
  if (!r || !sheet) return;
  const pts = sheet.points;
  if (pts === null || pts < 0 || pts > TOTAL_POINTS) return;

  const band = bandForPoints(pts);
  const delta = sheet.deltaTouched ? sheet.delta : band.delta;
  const declSide = declaringSideIds(r);

  let nextId = sheet.nextDeclarerId;
  if (band.outcome === "tie" && !nextId) nextId = r.declarerId;
  if (!nextId) return;

  r.defenderPoints = pts;
  r.winningSide = band.outcome;
  r.levelDeltas = {};
  r.closedAt = Date.now();

  if (band.outcome !== "tie") {
    const winners = band.outcome === "declaring"
      ? g.players.filter((p) => declSide.includes(p.id))
      : g.players.filter((p) => !declSide.includes(p.id));
    for (const p of winners) {
      r.levelDeltas[p.id] = delta;
      p.level = advanceLevel(p.level, delta);
    }
  }

  g.nextDeclarerId = nextId;
  sheet = null;
  revealIdx = null;
  saveGame(g);
  render();
}

/* ---------- Timeline & streaks ---------- */

// Replays closed rounds + manual adjustments in time order from the starting
// rank, producing the running standings after each event. Because every level
// change flows through here, the final line always equals the live standings.
function buildTimeline(g) {
  const floor = g.settings.startingRank;
  const events = [];
  for (const r of g.rounds) {
    if (r.winningSide === null) continue;
    events.push({ kind: "round", at: r.closedAt || r.startedAt || 0, round: r });
  }
  for (const adj of g.adjustments || []) {
    events.push({ kind: "adjust", at: adj.at || 0, adj });
  }
  events.sort((a, b) => a.at - b.at);

  const level = {};
  const streak = {};
  for (const p of g.players) { level[p.id] = floor; streak[p.id] = 0; }

  const rows = [];
  for (const ev of events) {
    let movers = [];
    if (ev.kind === "round") {
      const winners = Object.keys(ev.round.levelDeltas || {});
      for (const [pid, d] of Object.entries(ev.round.levelDeltas || {})) {
        level[pid] = advanceLevel(level[pid], d, floor);
      }
      for (const p of g.players) streak[p.id] = winners.includes(p.id) ? streak[p.id] + 1 : 0;
      movers = winners;
    } else {
      // A manual adjustment is a batch of per-player changes = one tally line.
      for (const ch of ev.adj.changes) {
        level[ch.playerId] = advanceLevel(level[ch.playerId], ch.delta, floor);
      }
      movers = ev.adj.changes.map((ch) => ch.playerId);
      // manual adjustments don't count toward win streaks
    }
    rows.push({ ev, level: { ...level }, streak: { ...streak }, movers });
  }
  return rows;
}

// Current consecutive winning-side count per player (from the last timeline row).
function computeStreaks(g) {
  const rows = buildTimeline(g);
  const streak = {};
  for (const p of g.players) streak[p.id] = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].ev.kind === "round") return rows[i].streak;
  }
  return streak;
}

// Adjust mode stages pending levels in `adjustDraft`; nothing is written until
// Done, and the whole batch commits as ONE adjustment event (one tally line).
function beginStandingsEdit() {
  standingsEdit = true;
  adjustDraft = {};
  for (const p of current.players) adjustDraft[p.id] = p.level;
  render();
}

function cancelStandingsEdit() {
  standingsEdit = false;
  adjustDraft = null;
  render();
}

function draftAdjust(pid, dir) {
  if (!adjustDraft) return;
  adjustDraft[pid] = advanceLevel(adjustDraft[pid], dir, current.settings.startingRank);
  render();
}

function commitStandingsEdit() {
  const g = current;
  const changes = [];
  if (adjustDraft) {
    for (const p of g.players) {
      const to = adjustDraft[p.id];
      if (to !== p.level) {
        changes.push({ playerId: p.id, from: p.level, to, delta: RANKS.indexOf(to) - RANKS.indexOf(p.level) });
        p.level = to;
      }
    }
  }
  if (changes.length) {
    g.adjustments.push({ at: Date.now(), changes });
    saveGame(g);
  }
  standingsEdit = false;
  adjustDraft = null;
  render();
}

/* ---------- Standings tab ---------- */

function renderStandingsTab() {
  const g = current;
  const sorted = [...g.players].sort((a, b) => {
    const d = RANKS.indexOf(b.level) - RANKS.indexOf(a.level);
    return d !== 0 ? d : a.name.localeCompare(b.name);
  });
  const topIdx = RANKS.indexOf(sorted[0].level);
  const streaks = computeStreaks(g);
  const editing = standingsEdit && g.status === "active";
  const floor = g.settings.startingRank;

  const pending = editing && g.players.some((p) => adjustDraft[p.id] !== p.level);

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
      <h2 style="margin:0">Standings</h2>
      ${g.status !== "active" ? "" : editing ? `
        <div style="display:flex;gap:8px">
          <button class="btn ghost small-btn" data-action="cancel-standings-edit">Cancel</button>
          <button class="btn primary small-btn" data-action="commit-standings-edit">Done</button>
        </div>` : `
        <button class="btn ghost small-btn" data-action="begin-standings-edit">Adjust</button>`}
    </div>
    ${editing ? `<p class="muted small">Correct any levels (e.g. the Jack Hook rule), then Done to save them as one line — or Cancel to discard.</p>` : ""}
    <div class="stack" style="margin-top:10px">
      ${sorted.map((p) => {
        const st = streaks[p.id] || 0;
        const disp = editing ? adjustDraft[p.id] : p.level;
        const changed = editing && disp !== p.level;
        return `
        <div class="standing-row ${!editing && RANKS.indexOf(p.level) === topIdx ? "leader" : ""}">
          <div class="lvl ${changed ? "pending" : ""}">${disp}</div>
          <div class="nm">${esc(p.name)}</div>
          ${changed ? `<span class="was">was ${p.level}</span>` : ""}
          ${!editing && st >= 2 ? `<span class="flame" title="${st} wins in a row">🔥 ${st}</span>` : ""}
          ${!editing && p.level === "A" ? `<span class="badge">at A</span>` : ""}
          ${editing ? `
            <div class="adjust">
              <button class="btn icon ghost" data-action="adjust-level" data-pid="${p.id}" data-dir="-1" ${disp === floor ? "disabled" : ""}>−</button>
              <button class="btn icon ghost" data-action="adjust-level" data-pid="${p.id}" data-dir="1" ${disp === "A" ? "disabled" : ""}>＋</button>
            </div>` : ""}
        </div>`;
      }).join("")}
    </div>
    ${editing ? `
      <div class="stack" style="margin-top:16px">
        <button class="btn primary block" data-action="commit-standings-edit" ${pending ? "" : "disabled"}>Save changes</button>
      </div>`
    : g.status === "active" ? `
      <div class="stack" style="margin-top:20px">
        <button class="btn danger block" data-action="end-game">End game</button>
      </div>` : ""}`;
}

/* ---------- History tab ---------- */

function renderHistoryTab() {
  const g = current;
  const rows = buildTimeline(g);
  if (!rows.length) return `<h2>History</h2><div class="empty">No rounds yet — the score tally builds here after each round.</div>`;

  const floor = g.settings.startingRank;
  // Column order follows the players list (stable across rounds).
  const cols = g.players;

  // Score-tally table: one row per event, cells = each player's level after it.
  const headCells = cols.map((p) => `<th title="${esc(p.name)}">${esc(p.name)}</th>`).join("");
  const startRow = `
    <tr class="start-row">
      <th class="rowlab">Start</th>
      ${cols.map(() => `<td>${floor}</td>`).join("")}
    </tr>`;

  const bodyRows = rows.map((row) => {
    const isRound = row.ev.kind === "round";
    let label, sub;
    if (isRound) {
      const r = row.ev.round;
      label = `R${r.index}`;
      sub = `${suitLabel(r.trumpSuit)}${esc(r.trumpRank)}`;
    } else {
      label = "⚙";
      sub = "adj";
    }
    const cells = cols.map((p) => {
      const moved = row.movers.includes(p.id);
      const st = row.streak[p.id] || 0;
      const flame = isRound && st >= 2 ? `<span class="cell-flame">🔥</span>` : "";
      return `<td class="${moved ? "moved" : ""}">${row.level[p.id]}${flame}</td>`;
    }).join("");
    return `
      <tr>
        <th class="rowlab"><span class="rl">${label}</span><span class="rl-sub">${sub}</span></th>
        ${cells}
      </tr>`;
  }).join("");

  const tally = `
    <div class="tally-wrap">
      <table class="tally">
        <thead><tr><th class="rowlab"></th>${headCells}</tr></thead>
        <tbody>${startRow}${bodyRows}</tbody>
      </table>
    </div>`;

  // Per-round detail (chronological), including hot-streak call-outs.
  const details = rows.filter((row) => row.ev.kind === "round").map((row) => {
    const r = row.ev.round;
    const friends = r.calledFriends.map((f, i) => {
      const by = r.revealedFriends[i];
      return `${cardHtml(f)}${by ? " → " + esc(playerName(g, by)) : ""}`;
    }).join(", ");
    let outcome, cls;
    if (r.winningSide === "declaring") { outcome = "Declaring wins"; cls = "declaring"; }
    else if (r.winningSide === "defending") { outcome = "Opponents win"; cls = "defending"; }
    else { outcome = "Tie"; cls = "tie"; }
    const deltas = Object.entries(r.levelDeltas);
    const deltaText = deltas.length
      ? ` · +${deltas[0][1]}: ${deltas.map(([pid]) => esc(playerName(g, pid))).join(", ")}`
      : "";
    const streakers = g.players.filter((p) => (row.streak[p.id] || 0) >= 2);
    const streakNote = streakers.length
      ? `<div class="streak-note">🔥 ${streakers.map((p) => `${esc(p.name)} — ${row.streak[p.id]} in a row`).join(" · ")}</div>`
      : "";
    return `
      <div class="round-card">
        <div class="head">
          <span>R${r.index} · ${esc(playerName(g, r.declarerId))} · ${esc(r.trumpRank)}${r.trumpSuit === "nt" ? " NT" : suitHtml(r.trumpSuit)}</span>
          <span class="outcome-${cls}">${outcome}</span>
        </div>
        <div class="detail">
          Friends: ${friends || "—"}<br>
          Opponents took <b>${r.defenderPoints}</b> pts${deltaText}
        </div>
        ${streakNote}
      </div>`;
  }).join("");

  // Manual adjustment log — each batch is one entry listing every change.
  const adjRows = (g.adjustments || []).slice().sort((a, b) => a.at - b.at).map((a) => `
    <div class="round-card">
      <div class="detail">⚙ Manual: ${a.changes.map((ch) => `${esc(playerName(g, ch.playerId))} ${ch.from} → ${ch.to}`).join(" · ")}</div>
    </div>`).join("");

  return `
    <h2>Score tally</h2>
    ${tally}
    <p class="muted small">▲ green = advanced this round · 🔥 = win streak. Scroll sideways for all players.</p>
    <h3>Rounds</h3>
    <div class="stack">${details || `<div class="empty">No rounds yet.</div>`}</div>
    ${adjRows ? `<h3>Manual adjustments</h3><div class="stack">${adjRows}</div>` : ""}`;
}

function suitLabel(id) {
  if (id === "nt") return "NT ";
  return suitHtml(id) + " ";
}

/* ============================================================
 * Import / export
 * ============================================================ */

function exportGame(g) {
  download(`finding-friends-${g.id}.json`, JSON.stringify(g, null, 2));
}

function importGameFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const g = JSON.parse(reader.result);
      if (!g || !Array.isArray(g.players) || !Array.isArray(g.rounds) || !g.settings) {
        throw new Error("Not a Finding Friends game file.");
      }
      if (!g.id || loadIndex().some((m) => m.id === g.id)) g.id = newId();
      if (!g.status) g.status = "active";
      if (!g.createdAt) g.createdAt = Date.now();
      normalizeGame(g);
      saveGame(g);
      render();
    } catch (e) {
      alert("Import failed: " + e.message);
    }
  };
  reader.readAsText(file);
}

/* ============================================================
 * Event wiring (delegated)
 * ============================================================ */

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const a = btn.dataset.action;

  switch (a) {
    /* --- home --- */
    case "new-game": {
      setupDraft = { count: 6, names: [], rank: "2" };
      route = "setup";
      render();
      break;
    }
    case "import":
      $("#import-file").click();
      break;
    case "open-game": {
      const g = loadGame(btn.dataset.id);
      if (!g) { alert("Could not load that game."); break; }
      current = g;
      route = "game";
      tab = g.status === "ended" ? "standings" : "round";
      startDraft = null;
      revealIdx = null;
      sheet = null;
      standingsEdit = false;
      adjustDraft = null;
      render();
      break;
    }
    case "export-game": {
      const g = loadGame(btn.dataset.id);
      if (g) exportGame(g);
      break;
    }
    case "delete-game": {
      if (confirm("Delete this game permanently? Export it first if you want a backup.")) {
        removeGame(btn.dataset.id);
        render();
      }
      break;
    }

    /* --- setup --- */
    case "back-home":
      route = "home";
      current = null;
      sheet = null;
      render();
      break;
    case "set-count":
      setupDraft.count = Number(btn.dataset.count);
      render();
      break;
    case "set-rank":
      setupDraft.rank = btn.dataset.rank;
      render();
      break;
    case "create-game":
      createGameFromDraft();
      break;

    /* --- game shell --- */
    case "tab":
      tab = btn.dataset.tab;
      revealIdx = null;
      standingsEdit = false;
      adjustDraft = null;
      render();
      break;
    case "begin-standings-edit":
      beginStandingsEdit();
      break;
    case "cancel-standings-edit":
      cancelStandingsEdit();
      break;
    case "commit-standings-edit":
      commitStandingsEdit();
      break;
    case "adjust-level":
      draftAdjust(btn.dataset.pid, Number(btn.dataset.dir));
      break;
    case "export-current":
      if (current) exportGame(current);
      break;
    case "end-game":
      if (confirm("End this game? Standings and history are preserved; the game moves to Finished.")) {
        current.status = "ended";
        saveGame(current);
        tab = "standings";
        render();
      }
      break;

    /* --- start round --- */
    case "pick-declarer":
      ensureStartDraft().declarerId = btn.dataset.pid;
      render();
      break;
    case "pick-trump":
      ensureStartDraft().trumpSuit = btn.dataset.suit;
      render();
      break;
    case "start-round":
      startRound();
      break;

    /* --- live round --- */
    case "toggle-reveal": {
      const i = Number(btn.dataset.idx);
      revealIdx = revealIdx === i ? null : i;
      render();
      break;
    }
    case "reveal-friend": {
      const r = openRound(current);
      r.revealedFriends[Number(btn.dataset.idx)] = btn.dataset.pid;
      revealIdx = null;
      saveGame(current);
      render();
      break;
    }
    case "clear-reveal": {
      const r = openRound(current);
      r.revealedFriends[Number(btn.dataset.idx)] = null;
      revealIdx = null;
      saveGame(current);
      render();
      break;
    }
    case "cancel-reveal":
      revealIdx = null;
      render();
      break;
    case "discard-round":
      if (confirm("Discard this round? Its declarer, trump, and friends will be forgotten.")) {
        current.rounds.pop();
        revealIdx = null;
        saveGame(current);
        render();
      }
      break;

    /* --- close sheet --- */
    case "open-close-sheet":
      sheet = { points: null, delta: 0, deltaTouched: false, nextDeclarerId: null };
      renderSheet();
      break;
    case "cancel-sheet":
      sheet = null;
      renderSheet();
      break;
    case "pick-next":
      sheet.nextDeclarerId = btn.dataset.pid;
      refreshSheetDynamic();
      break;
    case "confirm-close":
      confirmCloseRound();
      break;
  }
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (!t.dataset) return;

  if (t.dataset.field === "name") {
    setupDraft.names[Number(t.dataset.idx)] = t.value;
  } else if (t.dataset.field === "points") {
    const v = t.value.trim();
    sheet.points = v === "" ? null : Number(v);
    sheet.deltaTouched = false;
    sheet.nextDeclarerId = null;
    refreshSheetDynamic();
  } else if (t.dataset.field === "delta") {
    const v = Number(t.value);
    if (Number.isFinite(v) && v >= 0) {
      sheet.delta = v;
      sheet.deltaTouched = true;
      // update only the advancement preview line, keep focus in the input
      refreshDeltaPreview();
    }
  }
});

function refreshDeltaPreview() {
  const r = current && openRound(current);
  if (!r || !sheet || sheet.points === null) return;
  const band = bandForPoints(sheet.points);
  if (band.outcome === "tie") return;
  const declSide = declaringSideIds(r);
  const winners = band.outcome === "declaring"
    ? current.players.filter((p) => declSide.includes(p.id))
    : current.players.filter((p) => !declSide.includes(p.id));
  const delta = sheet.delta;
  const el = $("#delta-input");
  if (el && el.nextElementSibling) {
    el.nextElementSibling.innerHTML =
      "Advances: " + (winners.map((p) => `${esc(p.name)} ${p.level} → ${advanceLevel(p.level, delta)}`).join(" · ") || "—");
  }
}

document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset && t.dataset.field === "friend") {
    const f = ensureStartDraft().friends[Number(t.dataset.idx)];
    const part = t.dataset.part;
    if (part === "ordinal") f.ordinal = Number(t.value);
    else f[part] = t.value;
  } else if (t.id === "import-file" && t.files && t.files[0]) {
    importGameFile(t.files[0]);
    t.value = "";
  }
});

/* ============================================================
 * Boot
 * ============================================================ */

render();

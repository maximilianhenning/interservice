import './styles.css';
import type { Action, Card, Faction, GameState, RedInkEffect } from '../engine/types.js';
import { BOARD_SIZE, START } from '../engine/types.js';
import { createGame } from '../engine/state.js';
import { applyAction } from '../engine/actions.js';
import { aiTakeTurn } from '../engine/ai.js';
import { findConflicts, hasAnyLegalPlacement, legalPlacements } from '../engine/rules.js';
import { DG_FACTIONS, FACTIONS } from '../engine/cards.js';
import { BoardView, cellKey } from './board.js';
import { STRINGS, LANGUAGE_NAMES, detectLanguage } from './strings/index.js';
import type { Language } from './strings/index.js';
import type { Strings } from './strings/en.js';
import { runAutoPlay } from '../headless/autoplay.js';

// ---------------------------------------------------------------------------
// settings & stats (localStorage persistence)
// ---------------------------------------------------------------------------

interface Settings {
  faction: Faction;
  tableSize: number;
  difficulty: 1 | 2 | 3;
  legalAtTable: boolean;
  language: Language;
  showConflicts: boolean;
}

interface Stats {
  played: number;
  wins: number;
}

const LS_SETTINGS = 'interservice.settings';
const LS_STATS = 'interservice.stats';
const LS_TUTORIAL = 'interservice.tutorialSeen';

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(LS_SETTINGS);
    if (raw) return { ...defaultSettings(), ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { ...defaultSettings(), language: detectLanguage() };
}

function defaultSettings(): Settings {
  return {
    faction: 'trade',
    tableSize: 3,
    difficulty: 2,
    legalAtTable: false,
    language: 'en',
    showConflicts: true,
  };
}

function saveSettings(s: Settings): void {
  localStorage.setItem(LS_SETTINGS, JSON.stringify(s));
}

function loadStats(): Stats {
  try {
    const raw = localStorage.getItem(LS_STATS);
    if (raw) return JSON.parse(raw) as Stats;
  } catch { /* ignore */ }
  return { played: 0, wins: 0 };
}

function saveStats(s: Stats): void {
  localStorage.setItem(LS_STATS, JSON.stringify(s));
}

// ---------------------------------------------------------------------------
// app
// ---------------------------------------------------------------------------

const settings = loadSettings();
let stats = loadStats();

interface UIState {
  screen: 'setup' | 'game';
  state: GameState | null;
  selectedCardId: number | null;
  pendingRedInk: { cardId: number; effect: RedInkEffect; targets: { x: number; y: number }[] } | null;
  cursor: { x: number; y: number };
  lastMove: { x: number; y: number } | null;
  message: string | null;
  tutorialStep: number | null;
  board: BoardView | null;
}

const ui: UIState = {
  screen: 'setup',
  state: null,
  selectedCardId: null,
  pendingRedInk: null,
  cursor: { x: START.x, y: START.y },
  lastMove: null,
  message: null,
  tutorialStep: null,
  board: null,
};

const app = document.getElementById('app')!;

function T(): Strings {
  return STRINGS[settings.language];
}

function factionName(f: Faction): string {
  return T().factions[f];
}

// ---------------------------------------------------------------------------
// game creation
// ---------------------------------------------------------------------------

function buildFactions(): Faction[] {
  const size = settings.tableSize;
  const includeLegal = settings.legalAtTable || size === 5;
  const dgPool = DG_FACTIONS.filter((f) => f !== settings.faction);
  // deterministic-ish shuffle by seed
  const seed = (Date.now() % 2147483647) >>> 0;
  for (let i = dgPool.length - 1; i > 0; i--) {
    const j = (seed * (i + 1) + i * 7) % (i + 1);
    [dgPool[i], dgPool[j]] = [dgPool[j], dgPool[i]];
  }
  const factions: Faction[] = [settings.faction];
  const dgCount = includeLegal ? Math.min(size - 1, dgPool.length) : Math.min(size, dgPool.length + 1) - 1;
  for (let i = 0; i < dgCount; i++) factions.push(dgPool[i]);
  if (includeLegal) factions.push('legal');
  // dedupe just in case
  return [...new Set(factions)].slice(0, size) as Faction[];
}

function newGame(seed?: number): void {
  const s = seed ?? ((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0);
  ui.state = createGame({ seed: s, factions: buildFactions() });
  ui.selectedCardId = null;
  ui.pendingRedInk = null;
  ui.lastMove = null;
  ui.message = null;
  ui.screen = 'game';
  ui.tutorialStep = localStorage.getItem(LS_TUTORIAL) ? null : 0;
  render();
  pumpAI();
}

// ---------------------------------------------------------------------------
// dispatch
// ---------------------------------------------------------------------------

function dispatch(action: Action): void {
  if (!ui.state) return;
  try {
    ui.state = applyAction(ui.state, action);
    if (action.type === 'place') ui.lastMove = { x: action.x, y: action.y };
    ui.message = null;
  } catch (e) {
    ui.message = String((e as Error).message);
  }
  render();
}

function humanPlace(x: number, y: number): void {
  const s = ui.state;
  if (!s || s.phase !== 'playing' || s.currentPlayer !== 0) return;
  const card = s.players[0].hand.find((c) => c.id === ui.selectedCardId);
  if (!card || card.kind !== 'position') return;
  const ok = legalPlacements(s, 0, card).some((c) => c.x === x && c.y === y);
  if (!ok) {
    ui.message = T().game.illegal;
    render();
    return;
  }
  ui.selectedCardId = null;
  dispatch({ type: 'place', cardId: card.id, x, y });
  if (ui.tutorialStep === 1) {
    ui.tutorialStep = 2;
  }
  afterHumanAction();
}

function afterHumanAction(): void {
  const s = ui.state;
  if (!s) return;
  if (s.phase !== 'playing') {
    onGameOver();
    return;
  }
  if (s.currentPlayer === 0) {
    const maxP = s.extraPlacement ? 2 : 1;
    if (s.placementsThisTurn < maxP && hasAnyLegalPlacement(s, 0)) {
      ui.message = s.placementsThisTurn === 0 ? T().game.selectCard : T().game.mustPlace;
      render();
      return;
    }
    dispatch({ type: 'end_turn' });
  }
  pumpAI();
}

function playRedInkCard(card: Card): void {
  const effect = card.effect!;
  const needsTargets: Record<RedInkEffect, number> = {
    strategic_objection: 1,
    correct_as_principle: 2,
    out_of_remit: 2,
    split_difference: 2,
    red_line: 1,
    presidency_sympathetic: 0,
    fix_in_translation: 0,
    cabinet_level: 0,
  };
  const n = needsTargets[effect];
  if (n === 0) {
    dispatch({ type: 'redink', cardId: card.id });
    ui.pendingRedInk = null;
    afterHumanAction();
  } else {
    ui.pendingRedInk = { cardId: card.id, effect, targets: [] };
    ui.selectedCardId = null;
    ui.message = T().game.selectRedInk + ' ' + T().redInk[effect].desc;
    render();
  }
}

function boardClick(x: number, y: number): void {
  const s = ui.state;
  if (!s || s.phase !== 'playing' || s.currentPlayer !== 0) return;

  // red ink targeting mode
  if (ui.pendingRedInk) {
    ui.pendingRedInk.targets.push({ x, y });
    const need: Record<RedInkEffect, number> = {
      strategic_objection: 1,
      correct_as_principle: 2,
      out_of_remit: 2,
      split_difference: 2,
      red_line: 1,
      presidency_sympathetic: 0,
      fix_in_translation: 0,
      cabinet_level: 0,
    };
    const n = need[ui.pendingRedInk.effect];
    if (ui.pendingRedInk.targets.length >= n) {
      const pr = ui.pendingRedInk;
      const a: Action = { type: 'redink', cardId: pr.cardId };
      if (pr.targets[0]) {
        a.x = pr.targets[0].x;
        a.y = pr.targets[0].y;
      }
      if (pr.targets[1]) {
        // second cell: for swap/split it is x2,y2; for out_of_remit the first target is the source
        if (pr.effect === 'out_of_remit') {
          a.x1 = pr.targets[0].x;
          a.y1 = pr.targets[0].y;
          a.x2 = pr.targets[1].x;
          a.y2 = pr.targets[1].y;
        } else {
          a.x1 = pr.targets[0].x;
          a.y1 = pr.targets[0].y;
          a.x2 = pr.targets[1].x;
          a.y2 = pr.targets[1].y;
        }
      }
      ui.pendingRedInk = null;
      dispatch(a);
      afterHumanAction();
    } else {
      render();
    }
    return;
  }

  // turn up a face-down card (free action on your turn)
  const cell = s.cells[y][x];
  if (cell && !cell.faceUp) {
    dispatch({ type: 'turnup', x, y });
    afterHumanAction();
    return;
  }

  // place selected card
  if (ui.selectedCardId !== null) {
    humanPlace(x, y);
    return;
  }
}

// ---------------------------------------------------------------------------
// AI pump
// ---------------------------------------------------------------------------

let aiBusy = false;

function pumpAI(): void {
  const s = ui.state;
  if (!s || s.phase !== 'playing' || aiBusy) return;
  const cur = s.players[s.currentPlayer];
  if (!cur.isAI) return;
  aiBusy = true;
  render();
  setTimeout(() => {
    try {
      if (!ui.state) return;
      const acts = aiTakeTurn(ui.state, settings.difficulty);
      let st = ui.state;
      for (const a of acts) {
        if (st.phase === 'over') break;
        try {
          st = applyAction(st, a);
        } catch {
          break; // illegal action mid-sequence: stop cleanly
        }
        if (a.type === 'place') ui.lastMove = { x: a.x, y: a.y };
      }
      ui.state = st;
      if (st.phase === 'over') onGameOver();
      render();
    } finally {
      aiBusy = false;
    }
    pumpAI();
  }, 400);
}

function onGameOver(): void {
  stats.played++;
  const s = ui.state;
  if (s?.winner && s.winner.playerId === 0) stats.wins++;
  saveStats(stats);
  render();
}

// ---------------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function render(): void {
  app.innerHTML = '';
  if (ui.screen === 'setup') renderSetup();
  else renderGame();
}

function renderSetup(): void {
  const s = T().setup;
  const root = el('div', 'screen setup-screen');

  const title = el('h1', 'game-title', T().title);
  root.appendChild(title);
  root.appendChild(el('p', 'subtitle', T().subtitle));
  root.appendChild(el('p', 'disclaimer', T().disclaimer));

  const panel = el('div', 'panel');
  panel.appendChild(el('h2', '', s.heading));

  // faction picker
  panel.appendChild(el('label', 'field-label', s.yourDG));
  const factionRow = el('div', 'faction-row');
  for (const f of DG_FACTIONS) {
    const meta = FACTIONS[f];
    const b = el('button', 'faction-card' + (settings.faction === f ? ' selected' : ''));
    b.style.borderColor = meta.color;
    b.style.setProperty('--faction-color', meta.color);
    b.innerHTML = `<span class="faction-icon">${meta.icon}</span><span class="faction-name">${T().factions[f]}</span><span class="faction-blurb">${T().factionBlurbs[f]}</span>`;
    b.title = T().factionBlurbs[f];
    b.addEventListener('click', () => {
      settings.faction = f;
      saveSettings(settings);
      render();
    });
    factionRow.appendChild(b);
  }
  panel.appendChild(factionRow);

  // table size
  panel.appendChild(el('label', 'field-label', s.tableSize));
  const sizeRow = el('div', 'option-row');
  for (let n = 2; n <= 5; n++) {
    const b = el('button', 'chip' + (settings.tableSize === n ? ' selected' : ''), String(n));
    b.addEventListener('click', () => {
      settings.tableSize = n;
      saveSettings(settings);
      render();
    });
    sizeRow.appendChild(b);
  }
  panel.appendChild(sizeRow);

  // difficulty
  panel.appendChild(el('label', 'field-label', s.difficulty));
  const diffRow = el('div', 'option-row');
  const diffs: [1 | 2 | 3, string][] = [
    [1, s.easy],
    [2, s.medium],
    [3, s.hard],
  ];
  for (const [d, label] of diffs) {
    const b = el('button', 'chip' + (settings.difficulty === d ? ' selected' : ''), label);
    b.addEventListener('click', () => {
      settings.difficulty = d;
      saveSettings(settings);
      render();
    });
    diffRow.appendChild(b);
  }
  panel.appendChild(diffRow);

  // legal at table
  const legalLabel = el('label', 'checkbox-label');
  const legalCb = el('input') as HTMLInputElement;
  legalCb.type = 'checkbox';
  legalCb.checked = settings.legalAtTable || settings.tableSize === 5;
  legalCb.disabled = settings.tableSize === 5;
  legalCb.addEventListener('change', () => {
    settings.legalAtTable = legalCb.checked;
    saveSettings(settings);
  });
  legalLabel.appendChild(legalCb);
  legalLabel.appendChild(el('span', '', s.legalAtTable));
  panel.appendChild(legalLabel);
  panel.appendChild(el('p', 'hint', s.legalNote));

  // language
  panel.appendChild(el('label', 'field-label', s.language));
  const langSel = el('select', 'select') as HTMLSelectElement;
  for (const lang of Object.keys(LANGUAGE_NAMES) as Language[]) {
    const o = el('option', '', LANGUAGE_NAMES[lang]) as HTMLOptionElement;
    o.value = lang;
    o.selected = settings.language === lang;
    langSel.appendChild(o);
  }
  langSel.addEventListener('change', () => {
    settings.language = langSel.value as Language;
    saveSettings(settings);
    render();
  });
  panel.appendChild(langSel);

  // stats
  const statsBox = el('p', 'stats');
  statsBox.textContent =
    stats.played === 0 ? s.noStats : `${s.stats}: ${stats.played} ${s.gamesPlayed}, ${stats.wins} ${s.wins}`;
  panel.appendChild(statsBox);

  // buttons
  const btnRow = el('div', 'option-row');
  const startBtn = el('button', 'primary-btn', s.start);
  startBtn.addEventListener('click', () => newGame());
  const rulesBtn = el('button', 'ghost-btn', s.rules);
  rulesBtn.addEventListener('click', () => showRules());
  btnRow.appendChild(startBtn);
  btnRow.appendChild(rulesBtn);
  panel.appendChild(btnRow);

  root.appendChild(panel);
  app.appendChild(root);
}

function showRules(): void {
  const r = T().rules;
  const overlay = el('div', 'overlay');
  const card = el('div', 'panel rules-panel');
  card.appendChild(el('h2', '', r.heading));
  card.appendChild(el('p', 'rules-goal', r.goal));
  for (const k of ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'] as const) {
    card.appendChild(el('p', 'rule-line', r[k]));
  }
  card.appendChild(el('p', 'disclaimer', T().disclaimer));
  const close = el('button', 'primary-btn', r.close);
  close.addEventListener('click', () => overlay.remove());
  card.appendChild(close);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

function renderGame(): void {
  const s = ui.state;
  if (!s) return;
  const g = T().game;
  const root = el('div', 'screen game-screen');

  // header
  const header = el('div', 'game-header');
  const cur = s.players[s.currentPlayer];
  const turnInfo = el(
    'span',
    'turn-info',
    `${g.turn} ${s.turn} · ${g.currentPlayer}: ${factionName(cur.faction)}${cur.isAI ? ' 🤖' : ''}`,
  );
  header.appendChild(turnInfo);
  header.appendChild(
    el('span', 'conflict-info', `${g.conflicts}: ${findConflicts(s).length}`),
  );
  const endBtn = el('button', 'ghost-btn', g.endTurn);
  endBtn.disabled = s.currentPlayer !== 0 || s.phase !== 'playing';
  endBtn.addEventListener('click', () => {
    if (s.currentPlayer === 0 && s.phase === 'playing') {
      ui.selectedCardId = null;
      ui.pendingRedInk = null;
      dispatch({ type: 'end_turn' });
      pumpAI();
    }
  });
  const rulesBtn = el('button', 'ghost-btn', g.rules);
  rulesBtn.addEventListener('click', () => showRules());
  const quitBtn = el('button', 'ghost-btn', g.quit);
  quitBtn.addEventListener('click', () => {
    ui.screen = 'setup';
    ui.state = null;
    render();
  });
  header.appendChild(endBtn);
  header.appendChild(rulesBtn);
  header.appendChild(quitBtn);
  root.appendChild(header);

  // main area: board + side panel
  const main = el('div', 'game-main');
  const boardWrap = el('div', 'board-wrap');
  const canvas = el('canvas', 'board-canvas') as HTMLCanvasElement;
  canvas.tabIndex = 0;
  boardWrap.appendChild(canvas);
  main.appendChild(boardWrap);

  const side = el('div', 'side-panel');
  // players list
  const plist = el('div', 'players-list');
  for (const p of s.players) {
    const meta = FACTIONS[p.faction];
    const row = el(
      'div',
      'player-row' + (p.id === s.currentPlayer ? ' active' : ''),
    );
    row.innerHTML = `<span class="dot" style="background:${meta.color}"></span>
      <span>${meta.icon} ${factionName(p.faction)}${p.id === 0 ? ' (you)' : p.isAI ? ' 🤖' : ''}</span>
      <span class="tokens">🤝×${p.compromiseTokens}</span>
      <span class="hand-count">🂠×${p.hand.length}</span>`;
    plist.appendChild(row);
  }
  side.appendChild(plist);

  // message line
  const msg = el('p', 'message', ui.message ?? (s.currentPlayer === 0 ? g.selectCard : g.aiThinking));
  side.appendChild(msg);

  // conflicts toggle
  const confLabel = el('label', 'checkbox-label');
  const confCb = el('input') as HTMLInputElement;
  confCb.type = 'checkbox';
  confCb.checked = settings.showConflicts;
  confCb.addEventListener('change', () => {
    settings.showConflicts = confCb.checked;
    saveSettings(settings);
    render();
  });
  confLabel.appendChild(confCb);
  confLabel.appendChild(el('span', '', g.showConflicts));
  side.appendChild(confLabel);

  // log (last events)
  const logBox = el('div', 'log-box');
  for (const line of s.log.slice(-6)) logBox.appendChild(el('p', 'log-line', line));
  side.appendChild(logBox);

  main.appendChild(side);
  root.appendChild(main);

  // hand
  const hand = el('div', 'hand');
  hand.appendChild(el('h3', 'hand-title', g.yourHand));
  const handRow = el('div', 'hand-row');
  const myHand = s.players[0].hand;
  myHand.forEach((card, i) => {
    handRow.appendChild(renderHandCard(card, i));
  });
  hand.appendChild(handRow);
  root.appendChild(hand);

  app.appendChild(root);

  // board view
  const board = new BoardView(canvas, (x, y) => boardClick(x, y));
  ui.board = board;
  board.resize();
  const selected = myHand.find((c) => c.id === ui.selectedCardId) ?? null;
  const legalCells = new Set<string>();
  if (selected && selected.kind === 'position' && s.currentPlayer === 0 && s.phase === 'playing') {
    for (const c of legalPlacements(s, 0, selected)) legalCells.add(cellKey(c.x, c.y));
  }
  board.render(s, {
    selectedCardId: ui.selectedCardId,
    cursor: ui.cursor,
    pendingTargets: ui.pendingRedInk?.targets ?? [],
    showConflicts: settings.showConflicts,
    legalCells,
    lastMove: ui.lastMove,
  }, {
    startTile: T().misc.startTile,
    startTitle: T().misc.startTitle,
    faceDown: T().misc.faceDown,
    blocker: T().misc.blocker,
    conflictPair: T().misc.conflictPair,
  });

  // keyboard navigation
  window.onkeydown = (e) => {
    if (ui.screen !== 'game' || !ui.state) return;
    const k = e.key;
    if (k === 'ArrowUp') ui.cursor.y = Math.max(0, ui.cursor.y - 1);
    else if (k === 'ArrowDown') ui.cursor.y = Math.min(BOARD_SIZE - 1, ui.cursor.y + 1);
    else if (k === 'ArrowLeft') ui.cursor.x = Math.max(0, ui.cursor.x - 1);
    else if (k === 'ArrowRight') ui.cursor.x = Math.min(BOARD_SIZE - 1, ui.cursor.x + 1);
    else if (k === 'Enter') {
      boardClick(ui.cursor.x, ui.cursor.y);
      return;
    } else if (k === 'Escape') {
      ui.selectedCardId = null;
      ui.pendingRedInk = null;
    } else if (/^[1-9]$/.test(k)) {
      const idx = Number(k) - 1;
      const card = ui.state.players[0].hand[idx];
      if (card) selectHandCard(card);
    } else return;
    e.preventDefault();
    render();
  };

  // tutorial overlay
  if (ui.tutorialStep !== null && s.phase === 'playing') renderTutorial();
  else document.querySelectorAll('.tutorial-overlay').forEach((n) => n.remove());

  // game over overlay
  if (s.phase === 'over' && s.winner) renderGameOver();
}

function selectHandCard(card: Card): void {
  if (card.kind === 'redink') {
    if (ui.state?.currentPlayer === 0 && ui.state.phase === 'playing' && !ui.state.redInkPlayedThisTurn) {
      playRedInkCard(card);
    }
  } else {
    ui.selectedCardId = ui.selectedCardId === card.id ? null : card.id;
    ui.pendingRedInk = null;
    if (ui.tutorialStep === 0 && ui.selectedCardId !== null) ui.tutorialStep = 1;
    render();
  }
}

function renderHandCard(card: Card, index: number): HTMLElement {
  const isRed = card.kind === 'redink';
  const meta = FACTIONS[card.faction as Faction] ?? FACTIONS.legal;
  const b = el(
    'button',
    'hand-card' + (isRed ? ' redink-card' : '') + (ui.selectedCardId === card.id ? ' selected' : ''),
  );
  b.style.setProperty('--faction-color', isRed ? '#c0392b' : meta.color);
  if (card.hidden) {
    b.classList.add('hidden-card');
    b.innerHTML = `<span class="card-back-label">COM</span><span class="hand-card-sub">${T().misc.blind}</span>`;
  } else if (isRed) {
    const ri = T().redInk[card.effect!];
    b.innerHTML = `<span class="redink-stamp">✒</span><span class="hand-card-name">${ri.name}</span><span class="hand-card-sub">${ri.desc}</span>`;
  } else {
    b.innerHTML = `<span class="hand-card-icon">${meta.icon}</span>
      <span class="hand-card-value">${card.value}</span>
      <span class="hand-card-sub">${T().factions[card.faction as Faction] ?? ''}</span>`;
  }
  b.title = isRed ? T().redInk[card.effect!].name + ' — ' + T().redInk[card.effect!].desc : `${T().misc.value} ${card.value}`;
  b.setAttribute('aria-label', b.title);
  b.addEventListener('click', () => {
    if (ui.state?.currentPlayer !== 0 || ui.state.phase !== 'playing') return;
    selectHandCard(card);
  });
  const num = el('span', 'hand-card-num', String(index + 1));
  b.appendChild(num);
  return b;
}

// ---------------------------------------------------------------------------
// tutorial
// ---------------------------------------------------------------------------

function renderTutorial(): void {
  const tu = T().tutorial;
  const step = ui.tutorialStep ?? 0;
  const texts = [tu.step1, tu.step2, tu.step3, tu.step4, tu.step5];
  document.querySelectorAll('.tutorial-overlay').forEach((n) => n.remove());
  const overlay = el('div', 'overlay tutorial-overlay');
  const card = el('div', 'panel tutorial-panel');
  card.appendChild(el('p', 'tutorial-text', texts[step] ?? tu.step5));
  const row = el('div', 'option-row');
  if (step < texts.length - 1 && step >= 2) {
    const next = el('button', 'primary-btn', tu.next);
    next.addEventListener('click', () => {
      ui.tutorialStep = step + 1;
      render();
    });
    row.appendChild(next);
  }
  const skip = el('button', 'ghost-btn', tu.skip);
  skip.addEventListener('click', () => {
    ui.tutorialStep = null;
    localStorage.setItem(LS_TUTORIAL, '1');
    overlay.remove();
    render();
  });
  row.appendChild(skip);
  card.appendChild(row);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  // auto-advance steps 0->1 (card selected) and 1->2 (card placed) via events:
  if (step === 0 && ui.selectedCardId !== null) {
    ui.tutorialStep = 1;
  }
}

// ---------------------------------------------------------------------------
// game over
// ---------------------------------------------------------------------------

function renderGameOver(): void {
  const s = ui.state;
  if (!s?.winner) return;
  const o = T().over;
  const w = s.players[s.winner.playerId];
  const isYou = s.winner.playerId === 0;
  document.querySelectorAll('.overlay').forEach((n) => {
    if (n.querySelector('.gameover-panel')) n.remove();
  });
  const overlay = el('div', 'overlay');
  const card = el('div', 'panel gameover-panel');
  const reasonKey = s.winner.reason;
  const headline = isYou ? o.winnerIsYou : o.winnerIsAI.replace('{faction}', factionName(w.faction));
  card.appendChild(el('h2', '', headline));
  card.appendChild(
    el('p', 'gameover-reason', o[reasonKey].replace('{faction}', factionName(w.faction))),
  );
  card.appendChild(el('p', 'seed', o.seed.replace('{seed}', String(s.seed))));
  const row = el('div', 'option-row');
  const again = el('button', 'primary-btn', o.playAgain);
  again.addEventListener('click', () => {
    overlay.remove();
    newGame();
  });
  const setup = el('button', 'ghost-btn', o.toSetup);
  setup.addEventListener('click', () => {
    overlay.remove();
    ui.screen = 'setup';
    ui.state = null;
    render();
  });
  row.appendChild(again);
  row.appendChild(setup);
  card.appendChild(row);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

// ---------------------------------------------------------------------------
// headless & demo modes (for automated testing with headless Firefox)
// ---------------------------------------------------------------------------

function runHeadlessMode(params: URLSearchParams): void {
  const games = Number(params.get('games') ?? 200);
  const seed = Number(params.get('seed') ?? 1);
  const depth = Number(params.get('depth') ?? 1);
  const stats = runAutoPlay({ games, seedBase: seed, depth });
  const pre = document.createElement('pre');
  pre.id = 'headless-result';
  pre.textContent = JSON.stringify(stats);
  document.body.appendChild(pre);
  document.title = 'HEADLESS_DONE';
}

function runDemoMode(): void {
  // start a fixed game and auto-play a few turns (any participant) so the
  // board is visibly populated for screenshots/testing
  settings.faction = 'trade';
  settings.tableSize = 3;
  settings.difficulty = 1;
  newGame(1234);
  let guard = 0;
  while (
    ui.state &&
    ui.state.phase === 'playing' &&
    ui.state.cells.flat().filter(Boolean).length < 9 &&
    guard < 40
  ) {
    const acts = aiTakeTurn(ui.state, 1);
    for (const a of acts) {
      if (ui.state.phase === 'over') break;
      try {
        ui.state = applyAction(ui.state, a);
      } catch {
        break;
      }
    }
    guard++;
  }
  render();
}

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------

function boot(): void {
  // debug/testing handle (used by headless Firefox tests via Marionette)
  (window as unknown as Record<string, unknown>).__interservice = { ui, settings, newGame, dispatch, boardClick };
  (window as unknown as Record<string, unknown>).__errors = [];
  window.addEventListener('error', (e) => {
    ((window as unknown as Record<string, unknown>).__errors as string[]).push(String(e.message));
  });
  const params = new URLSearchParams(location.search);
  if (params.has('headless')) {
    runHeadlessMode(params);
    return;
  }
  if (params.has('demo')) {
    runDemoMode();
    return;
  }
  render();
}

boot();

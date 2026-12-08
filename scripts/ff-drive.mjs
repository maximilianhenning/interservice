// Minimal Marionette (Firefox automation protocol) client + UI smoke test.
// Usage: node scripts/ff-drive.mjs [baseUrl]
// Requires Firefox running with: --headless --marionette --marionette-port 2828
// Writes screenshots to /tmp and prints a JSON summary.

import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const SHOTS = path.join(os.tmpdir(), 'interservice-shots');
fs.mkdirSync(SHOTS, { recursive: true });

const BASE = process.argv[2] ?? 'http://127.0.0.1:4173/';
const PORT = 2828;

function connect() {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(PORT, '127.0.0.1');
    let buf = Buffer.alloc(0);
    const waiters = [];
    let greeting = null;
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      // messages are framed as <byteLength>:<json>
      while (true) {
        const colon = buf.indexOf(':');
        if (colon < 0) break;
        const len = Number(buf.slice(0, colon).toString());
        if (buf.length < colon + 1 + len) break;
        const msg = JSON.parse(buf.slice(colon + 1, colon + 1 + len).toString());
        buf = buf.slice(colon + 1 + len);
        if (!greeting) {
          greeting = msg;
          resolve({ sock, send, waiters });
        } else if (waiters.length > 0) {
          waiters.shift()(msg);
        }
      }
    });
    sock.on('error', reject);
    let id = 0;
    function send(command, params = {}) {
      return new Promise((res) => {
        const msgId = ++id;
        waiters.push(res);
        const payload = JSON.stringify([0, msgId, command, params]);
        sock.write(`${Buffer.byteLength(payload)}:${payload}`);
      });
    }
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { send } = await connect();
  const summary = { steps: [] };
  const step = (name, ok, detail) => {
    summary.steps.push({ name, ok, detail: detail === undefined ? null : detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : ''}`);
  };

  await send('WebDriver:NewSession', { capabilities: { alwaysMatch: { 'moz:headless': true } } });

  // 1. setup screen
  await send('WebDriver:Navigate', { url: BASE });
  await sleep(1500);
  let r = await send('WebDriver:ExecuteScript', {
    script: `return {
      title: document.title,
      errors: window.__errors ?? [],
      setup: !!document.querySelector('.setup-screen'),
      factionCards: document.querySelectorAll('.faction-card').length,
      disclaimer: (document.querySelector('.disclaimer')?.textContent ?? '').slice(0, 60),
      hasStart: !!document.querySelector('.primary-btn'),
    };`,
    args: [],
  });
  let v = r[3]?.value ?? r[3];
  step('setup screen renders', v.setup === true && v.factionCards === 4 && v.hasStart === true, v);
  step('no JS errors on setup', Array.isArray(v.errors) && v.errors.length === 0, v.errors);

  let shot = await send('WebDriver:TakeScreenshot', {});
  fs.writeFileSync(path.join(SHOTS, 'shot-setup.png'), Buffer.from((shot[3]?.value ?? shot[3]), 'base64'));

  // 2. start a game, play one card via simulated clicks
  r = await send('WebDriver:ExecuteScript', {
    script: `
      document.querySelector('.primary-btn').click();
      return { screen: window.__interservice.ui.screen, phase: window.__interservice.ui.state?.phase,
               hand: window.__interservice.ui.state?.players[0].hand.length };
    `,
    args: [],
  });
  v = r[3]?.value ?? r[3];
  step('game starts', v.screen === 'game' && v.phase === 'playing' && v.hand === 6, v);

  await sleep(500);
  r = await send('WebDriver:ExecuteScript', {
    script: `
      const { ui, boardClick } = window.__interservice;
      const hand = ui.state.players[0].hand;
      const idx = hand.findIndex(c => c.kind === 'position');
      document.querySelectorAll('.hand-card')[idx].click();
      const selected = ui.selectedCardId;
      boardClick(3, 2); // cell directly above the start tile — always legal
      return { selected, lastMove: ui.lastMove,
               boardOccupied: ui.state.cells.flat().filter(Boolean).length };
    `,
    args: [],
  });
  v = r[3]?.value ?? r[3];
  step('human can place a card', v.selected !== null && v.lastMove && v.lastMove.x === 3 && v.lastMove.y === 2 && v.boardOccupied === 2, v);

  // 3. let the game run (human auto-plays simple moves) until it ends or 90s
  r = await send('WebDriver:ExecuteScript', {
    script: `
      const { ui, boardClick } = window.__interservice;
      window.__auto = setInterval(() => {
        const s = ui.state;
        if (!s || s.phase !== 'playing') return;
        if (s.currentPlayer !== 0) return; // AI handled by app timers
        // turn up any face-down card
        for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
          const c = s.cells[y][x];
          if (c && !c.faceUp) { boardClick(x, y); return; }
        }
        const card = s.players[0].hand.find(c => c.kind === 'position');
        if (!card) { document.querySelector('.game-header .ghost-btn')?.click(); return; }
        ui.selectedCardId = card.id;
        // find first legal cell
        for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
          const before = s.cells.flat().filter(Boolean).length;
          boardClick(x, y);
          if (ui.lastMove && ui.lastMove.x === x && ui.lastMove.y === y) return;
        }
        document.querySelector('.game-header .ghost-btn')?.click(); // end turn if stuck
      }, 600);
      return true;
    `,
    args: [],
  });
  let over = false;
  for (let i = 0; i < 45; i++) {
    await sleep(2000);
    r = await send('WebDriver:ExecuteScript', {
      script: `const ui = window.__interservice.ui; return {
        phase: ui.state.phase, turn: ui.state.turn, currentPlayer: ui.state.currentPlayer,
        occupied: ui.state.cells.flat().filter(Boolean).length,
        errors: window.__errors ?? [],
        handCount: document.querySelectorAll('.hand-card').length,
        canvasDrawn: (() => { const c = document.querySelector('.board-canvas'); return c && c.width > 0; })(),
        gameoverShown: !!document.querySelector('.gameover-panel'),
      };`,
      args: [],
    });
    v = r[3]?.value ?? r[3];
    if (v.phase === 'over') {
      over = true;
      break;
    }
  }
  step('game runs to completion (AI turns + human auto)', over && v.gameoverShown === true, v);
  step('no JS errors during full game', Array.isArray(v.errors) && v.errors.length === 0, v.errors);
  step('hand UI renders', v.handCount >= 0 && v.canvasDrawn === true, { handCount: v.handCount, canvasDrawn: v.canvasDrawn });

  shot = await send('WebDriver:TakeScreenshot', {});
  fs.writeFileSync(path.join(SHOTS, 'shot-game.png'), Buffer.from((shot[3]?.value ?? shot[3]), 'base64'));

  // 4. in-browser headless autoplay
  await send('WebDriver:Navigate', { url: BASE + '?headless=1&games=150&seed=5' });
  let done = false;
  for (let i = 0; i < 40 && !done; i++) {
    await sleep(2000);
    r = await send('WebDriver:ExecuteScript', {
      script: `return { title: document.title, has: !!document.getElementById('headless-result') };`,
      args: [],
    });
    v = r[3]?.value ?? r[3];
    done = v.title === 'HEADLESS_DONE' && v.has;
  }
  step('in-browser headless autoplay completes', done);
  if (done) {
    r = await send('WebDriver:ExecuteScript', {
      script: `const el = document.getElementById('headless-result'); const s = JSON.parse(el.textContent);
        return { games: s.games, winRateByFaction: s.winRateByFaction, winReasonCounts: s.winReasonCounts, legalWinReasons: s.legalWinReasons, avgTurns: s.avgTurns };`,
      args: [],
    });
    summary.headlessStats = r[3]?.value ?? r[3];
    console.log('headless stats:', JSON.stringify(summary.headlessStats));
  }

  await send('WebDriver:DeleteSession', {}).catch(() => null);
  console.log(JSON.stringify(summary));
  const failed = summary.steps.filter((s) => !s.ok).length;
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('DRIVER ERROR', e);
  process.exit(2);
});

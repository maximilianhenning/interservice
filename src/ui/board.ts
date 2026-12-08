import type { GameState } from '../engine/types.js';
import { FACTIONS, NEUTRAL_META } from '../engine/cards.js';
import { findConflicts, legalPlacements } from '../engine/rules.js';
import { BOARD_SIZE } from '../engine/types.js';

export interface BoardRenderState {
  selectedCardId: number | null;
  cursor: { x: number; y: number };
  pendingTargets: { x: number; y: number }[];
  showConflicts: boolean;
  legalCells: Set<string>; // "x,y" cells where the selected card may go
  lastMove: { x: number; y: number } | null;
}

const key = (x: number, y: number) => `${x},${y}`;

export class BoardView {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;

  constructor(
    public canvas: HTMLCanvasElement,
    private onCellClick: (x: number, y: number) => void,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    this.ctx = ctx;
    canvas.addEventListener('click', (e) => {
      const rect = canvas.getBoundingClientRect();
      const cell = this.cellAt(e.clientX - rect.left, e.clientY - rect.top);
      if (cell) this.onCellClick(cell.x, cell.y);
    });
  }

  resize(): void {
    const size = this.canvas.clientWidth;
    if (size <= 0) return;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(size * this.dpr);
    this.canvas.height = Math.round(size * this.dpr);
  }

  cellSize(): number {
    return this.canvas.width / BOARD_SIZE;
  }

  cellAt(px: number, py: number): { x: number; y: number } | null {
    const s = this.cellSize();
    const x = Math.floor(px / s);
    const y = Math.floor(py / s);
    if (x < 0 || y < 0 || x >= BOARD_SIZE || y >= BOARD_SIZE) return null;
    return { x, y };
  }

  render(state: GameState, ui: BoardRenderState, strings: { startTile: string; startTitle: string; faceDown: string; blocker: string; conflictPair: string }): void {
    const ctx = this.ctx;
    const S = this.cellSize();
    const W = this.canvas.width;
    ctx.clearRect(0, 0, W, W);

    // paper background
    ctx.fillStyle = '#f4ecd8';
    ctx.fillRect(0, 0, W, W);
    // subtle paper fibres
    ctx.strokeStyle = 'rgba(120, 100, 60, 0.06)';
    ctx.lineWidth = 1;
    for (let i = 0; i < W; i += 7) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 3, W);
      ctx.stroke();
    }

    // grid
    ctx.strokeStyle = 'rgba(60, 50, 30, 0.25)';
    ctx.lineWidth = Math.max(1, S * 0.02);
    for (let i = 0; i <= BOARD_SIZE; i++) {
      ctx.beginPath();
      ctx.moveTo(i * S, 0);
      ctx.lineTo(i * S, W);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * S);
      ctx.lineTo(W, i * S);
      ctx.stroke();
    }

    // conflicts (red wavy links between conflicting adjacent cards)
    if (ui.showConflicts) {
      const conflicts = findConflicts(state);
      ctx.strokeStyle = 'rgba(200, 30, 30, 0.85)';
      ctx.lineWidth = Math.max(2, S * 0.05);
      for (const c of conflicts) {
        const ax = (c.a.x + 0.5) * S;
        const ay = (c.a.y + 0.5) * S;
        const bx = (c.b.x + 0.5) * S;
        const by = (c.b.y + 0.5) * S;
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(mx, my - S * 0.12, bx, by);
        ctx.stroke();
      }
    }

    // legal placement dots
    if (ui.selectedCardId !== null && ui.legalCells.size > 0) {
      ctx.fillStyle = 'rgba(30, 160, 60, 0.55)';
      for (const k of ui.legalCells) {
        const [x, y] = k.split(',').map(Number);
        ctx.beginPath();
        ctx.arc((x + 0.5) * S, (y + 0.5) * S, S * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // cards
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const card = state.cells[y][x];
        if (!card) continue;
        this.drawCard(card, x, y, S, strings);
      }
    }

    // pending red-ink targets
    ctx.strokeStyle = '#c0392b';
    ctx.lineWidth = Math.max(2, S * 0.06);
    for (const t of ui.pendingTargets) {
      ctx.strokeRect(t.x * S + 2, t.y * S + 2, S - 4, S - 4);
    }

    // last move marker
    if (ui.lastMove) {
      ctx.strokeStyle = 'rgba(255, 200, 40, 0.9)';
      ctx.lineWidth = Math.max(2, S * 0.05);
      ctx.strokeRect(ui.lastMove.x * S + 1, ui.lastMove.y * S + 1, S - 2, S - 2);
    }

    // keyboard cursor
    ctx.strokeStyle = '#222';
    ctx.lineWidth = Math.max(2, S * 0.07);
    ctx.setLineDash([S * 0.12, S * 0.08]);
    ctx.strokeRect(ui.cursor.x * S + 3, ui.cursor.y * S + 3, S - 6, S - 6);
    ctx.setLineDash([]);
  }

  private drawCard(
    card: NonNullable<GameState['cells'][number][number]>,
    x: number,
    y: number,
    S: number,
    strings: { startTile: string; startTitle: string; faceDown: string; blocker: string },
  ): void {
    const ctx = this.ctx;
    const px = x * S + S * 0.06;
    const py = y * S + S * 0.06;
    const w = S * 0.88;
    const h = S * 0.88;

    // face-down card = blue Commission folder back
    if (!card.faceUp) {
      ctx.fillStyle = '#1e3a8a';
      roundRect(ctx, px, py, w, h, S * 0.08);
      ctx.fill();
      ctx.fillStyle = '#f4ecd8';
      ctx.font = `bold ${Math.round(S * 0.22)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('COM', px + w / 2, py + h / 2 - S * 0.06);
      ctx.font = `${Math.round(S * 0.1)}px sans-serif`;
      ctx.fillText(strings.faceDown.split('—')[0].trim(), px + w / 2, py + h / 2 + S * 0.16);
      return;
    }

    const meta = card.faction === 'neutral' ? NEUTRAL_META : FACTIONS[card.faction as keyof typeof FACTIONS];
    const isStart = card.faction === 'neutral';

    // card body
    ctx.fillStyle = isStart ? '#e8e2d0' : tint(meta.color, 0.82);
    roundRect(ctx, px, py, w, h, S * 0.08);
    ctx.fill();

    // faction border pattern (colour-blind safe: pattern differs per faction)
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = Math.max(2, S * 0.05);
    roundRect(ctx, px, py, w, h, S * 0.08);
    ctx.stroke();
    this.drawPattern(meta.pattern, meta.color, px, py, w, h, S);

    if (isStart) {
      ctx.fillStyle = '#444';
      ctx.font = `${Math.round(S * 0.3)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(meta.icon, px + w / 2, py + h * 0.38);
      ctx.font = `bold ${Math.round(S * 0.11)}px sans-serif`;
      ctx.fillText(strings.startTile, px + w / 2, py + h * 0.72);
      return;
    }

    // icon + value
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(S * 0.3)}px sans-serif`;
    ctx.fillText(meta.icon, px + w / 2, py + h * 0.3);
    ctx.fillStyle = '#1a1a1a';
    ctx.font = `bold ${Math.round(S * 0.34)}px sans-serif`;
    ctx.fillText(String(card.value), px + w / 2, py + h * 0.72);

    // red-line stamp
    if (card.blocker) {
      ctx.save();
      ctx.translate(px + w / 2, py + h * 0.5);
      ctx.rotate(-0.25);
      ctx.strokeStyle = '#c0392b';
      ctx.lineWidth = Math.max(1.5, S * 0.03);
      ctx.strokeRect(-w * 0.42, -h * 0.12, w * 0.84, h * 0.24);
      ctx.fillStyle = '#c0392b';
      ctx.font = `bold ${Math.round(S * 0.12)}px sans-serif`;
      ctx.fillText(strings.blocker.split('—')[0].trim(), 0, 0);
      ctx.restore();
    }
  }

  private drawPattern(
    pattern: 'solid' | 'stripe' | 'dots' | 'dash' | 'cross',
    color: string,
    px: number,
    py: number,
    w: number,
    h: number,
    S: number,
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    roundRect(ctx, px + 2, py + 2, w - 4, h - 4, S * 0.06);
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1, S * 0.025);
    const step = S * 0.16;
    if (pattern === 'stripe') {
      for (let i = -h; i < w + h; i += step) {
        ctx.beginPath();
        ctx.moveTo(px + i, py);
        ctx.lineTo(px + i + h, py + h);
        ctx.stroke();
      }
    } else if (pattern === 'dots') {
      for (let gx = px + step / 2; gx < px + w; gx += step) {
        for (let gy = py + step / 2; gy < py + h; gy += step) {
          ctx.beginPath();
          ctx.arc(gx, gy, S * 0.03, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (pattern === 'dash') {
      ctx.setLineDash([S * 0.08, S * 0.06]);
      for (let gx = px; gx < px + w; gx += step) {
        ctx.beginPath();
        ctx.moveTo(gx, py);
        ctx.lineTo(gx, py + h);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    } else if (pattern === 'cross') {
      for (let i = -h; i < w + h; i += step) {
        ctx.beginPath();
        ctx.moveTo(px + i, py);
        ctx.lineTo(px + i + h, py + h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(px + i + h, py);
        ctx.lineTo(px + i, py + h);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Mix a hex colour towards white. */
function tint(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return `rgb(${mix(r)},${mix(g)},${mix(b)})`;
}

export { key as cellKey, legalPlacements };

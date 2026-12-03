import type { Assets } from './assets.ts';
import type { Cell } from './engine.ts';
import { BOARD_C, BOARD_R, cellIndex, cellRect } from './engine.ts';

export interface Pulse {
  r: number;
  c: number;
  owner: 1 | 2;
  showExtra: boolean;
}

export interface Flash {
  ticks: number;
  count: number;
  owner: 0 | 1 | 2;
}

export interface RenderState {
  board: Cell[];
  color: boolean;
  pulse: Pulse | null;
  /** Cell index -> snapshot of the cell being inverted. */
  flashes: ReadonlyMap<number, Flash>;
}

const BOMB_OFFSETS: Record<number, ReadonlyArray<readonly [number, number]>> = {
  1: [[16, 16]],
  2: [
    [4, 16],
    [28, 16],
  ],
  3: [
    [4, 4],
    [28, 4],
    [16, 28],
  ],
  4: [
    [4, 4],
    [28, 4],
    [4, 28],
    [28, 28],
  ],
};

export function createRenderer(
  canvas: HTMLCanvasElement,
  assets: Assets
): { draw(state: RenderState): void; width: number; height: number } {
  const board = assets.manifest.board;
  const originX = board.originX;
  const originY = board.originY;
  const width = board.rows * board.cellWidth;
  const height = board.cols * board.cellHeight;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create a 2D canvas context');
  ctx.imageSmoothingEnabled = false;

  const pictureFor = (owner: 1 | 2, color: boolean) => {
    const id = owner === 2 ? (color ? '257' : '259') : color ? '256' : '258';
    return assets.pictures[id];
  };

  const draw = (state: RenderState) => {
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.translate(-originX, -originY);

    for (let r = 0; r < BOARD_R; r++) {
      for (let c = 0; c < BOARD_C; c++) {
        const index = cellIndex(r, c);
        const cell = state.board[index];
        const flash = state.flashes.get(index);
        let count = flash ? flash.count : cell.count;
        let owner = flash ? flash.owner : cell.owner;
        if (state.pulse && state.pulse.r === r && state.pulse.c === c) {
          owner = state.pulse.owner;
          if (state.pulse.showExtra) count += 1;
        }
        if (count <= 0) continue;
        const displayCount = Math.min(4, count);
        const offsets = BOMB_OFFSETS[displayCount];
        const ownerForPicture: 1 | 2 = owner === 2 ? 2 : 1;
        const picture = pictureFor(ownerForPicture, state.color);
        const rect = cellRect(r, c);
        for (const [dx, dy] of offsets) {
          ctx.drawImage(
            picture.image,
            rect.x + dx + picture.frameLeft,
            rect.y + dy + picture.frameTop
          );
        }
      }
    }

    // FrameRect after the pictures, exactly like export_10.
    ctx.fillStyle = '#000000';
    for (let r = 0; r < BOARD_R; r++) {
      for (let c = 0; c < BOARD_C; c++) {
        const { x, y, w, h } = cellRect(r, c);
        ctx.fillRect(x, y, w, 1);
        ctx.fillRect(x, y + h - 1, w, 1);
        ctx.fillRect(x, y, 1, h);
        ctx.fillRect(x + w - 1, y, 1, h);
      }
    }

    // InvertRect flashes: explosion cells and the idle attract loop.
    if (state.flashes.size > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#ffffff';
      for (const index of state.flashes.keys()) {
        const r = Math.floor(index / BOARD_C);
        const c = index % BOARD_C;
        const { x, y, w, h } = cellRect(r, c);
        ctx.fillRect(x, y, w, h);
      }
      ctx.restore();
    }

    ctx.restore();

    // Window outline.
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, 1);
    ctx.fillRect(0, 0, 1, height);
    ctx.fillRect(width - 1, 0, 1, height);
    ctx.fillRect(0, height - 1, width, 1);
  };

  return { draw, width, height };
}

/** export_13's idle scan order: r 0..5 outer, c 0..4 inner. */
export function nextIdleCell(
  board: Cell[],
  fromIndex: number
): { index: number; next: number } | null {
  for (let step = 0; step < BOARD_R * BOARD_C; step++) {
    const k = (fromIndex + step) % (BOARD_R * BOARD_C);
    const r = k % BOARD_R;
    const c = Math.floor(k / BOARD_R);
    const index = cellIndex(r, c);
    if (board[index].count > 0) {
      return { index, next: (k + 1) % (BOARD_R * BOARD_C) };
    }
  }
  return null;
}

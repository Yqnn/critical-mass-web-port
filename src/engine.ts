/**
 * Critical Mass - game rules and computer player.
 *
 * This module is a direct translation of the 68K game logic in CODE 5 of the
 * original application. Offsets in comments refer to the original CODE 5
 * addresses (resource offsets, after the 2-byte resource length prefix) and
 * A5-relative globals.
 *
 * Board geometry (A5-0x0E0C, 30 records of 12 bytes):
 *   The board is 6 columns across (r, the outer loop, 60 bytes apart) and
 *   5 rows down (c, the inner loop, 12 bytes apart). It is stored transposed
 *   relative to what the display looks like.
 *
 * Cell record:
 *   +0x00 count       bombs in the square
 *   +0x02 threshold   critical mass: 2 corner, 3 edge, 4 interior
 *   +0x04 owner       0 empty, 1 human, 2 computer
 *   +0x06 legal       can the current player place here (recomputed each poll)
 *   +0x08 critical    count >= threshold (set by DetectCriticals)
 *   +0x0A value       evaluation weight: 3 corner, 1 edge, 0 interior
 */

export const BOARD_R = 6;
export const BOARD_C = 5;
export const CELL_COUNT = BOARD_R * BOARD_C;

export const HUMAN = 1;
export const COMPUTER = 2;

/** Evaluation sentinels from fn 0x000C0: +22222 / -22222. */
export const SCORE_WIN = 22222;
export const SCORE_LOSS = -22222;
/** Search bounds from 0x5BA0 (+23456) and 0xA460 (-23456). */
const SEARCH_MAX = 23456;
const SEARCH_MIN = -23456;

export interface Cell {
  count: number;
  threshold: number;
  owner: 0 | 1 | 2;
  legal: boolean;
  critical: boolean;
  value: number;
}

export type Owner = 0 | 1 | 2;

export interface Move {
  r: number;
  c: number;
}

export interface Detection {
  critical: boolean;
  winner: 0 | 1 | 2;
}

export interface Choice extends Move {
  score: number;
  suggestion: Move;
}

/** Cell index for the original 60*r + 12*c layout. */
export function cellIndex(r: number, c: number): number {
  return r * BOARD_C + c;
}

/** Screen position of the cell inside the 382x304 content area. */
export function cellRect(
  r: number,
  c: number
): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  return { x: 10 + 60 * r, y: 2 + 60 * c, w: 60, h: 60 };
}

/** fn 0x000860: true for the four corner squares. */
export function isCorner(r: number, c: number): boolean {
  return (
    (r === 0 && c === 0) ||
    (r === 0 && c === BOARD_C - 1) ||
    (r === BOARD_R - 1 && c === 0) ||
    (r === BOARD_R - 1 && c === BOARD_C - 1)
  );
}

/** fn 0x0008B2: true for any square on the outer edge (corners included). */
export function isEdge(r: number, c: number): boolean {
  return r === 0 || c === 0 || r === BOARD_R - 1 || c === BOARD_C - 1;
}

/** fn 0x0008E0: assign thresholds and evaluation weights. */
export function cellKind(
  r: number,
  c: number
): {
  threshold: number;
  value: number;
} {
  if (isCorner(r, c)) return { threshold: 2, value: 3 };
  if (isEdge(r, c)) return { threshold: 3, value: 1 };
  return { threshold: 4, value: 0 };
}

export function createBoard(): Cell[] {
  const board: Cell[] = [];
  for (let r = 0; r < BOARD_R; r++) {
    for (let c = 0; c < BOARD_C; c++) {
      const { threshold, value } = cellKind(r, c);
      board.push({
        count: 0,
        threshold,
        owner: 0,
        legal: false,
        critical: false,
        value,
      });
    }
  }
  return board;
}

export function cloneBoard(board: Cell[]): Cell[] {
  return board.map((cell) => ({ ...cell }));
}

/** export_16 (0x000822): clear counts, owners and critical flags. */
export function clearBoard(board: Cell[]): void {
  for (const cell of board) {
    cell.count = 0;
    cell.owner = 0;
    cell.critical = false;
    cell.legal = false;
  }
}

/** fn 0x00073E: recompute the "can place here" flag for the current player. */
export function updateLegalFlags(board: Cell[], turn: 1 | 2): void {
  for (const cell of board) {
    cell.legal = cell.count === 0 || cell.owner === turn;
  }
}

/** export_18 (0x000C16): a side needs more than one square to win. */
export function winnerOf(board: Cell[]): 0 | 1 | 2 {
  let human = 0;
  let computer = 0;
  for (const cell of board) {
    if (cell.owner === HUMAN) human++;
    else if (cell.owner === COMPUTER) computer++;
  }
  if (human === 0 && computer > 1) return COMPUTER;
  if (computer === 0 && human > 1) return HUMAN;
  return 0;
}

/**
 * export_17 (0x0009DC): detect critical squares.
 *
 * The original clears the board-wide flag, checks for a winner, and returns
 * immediately when there is one, leaving the per-cell flags untouched. That
 * early exit stops a cascade as soon as the board is decided.
 */
export function detectCriticals(board: Cell[]): Detection {
  const winner = winnerOf(board);
  if (winner !== 0) return { critical: false, winner };

  let critical = false;
  for (const cell of board) {
    if (cell.count >= cell.threshold) {
      cell.critical = true;
      critical = true;
    } else {
      cell.critical = false;
    }
  }
  return { critical, winner: 0 };
}

const NEIGHBOURS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * export_19 (0x000A5C): explode one generation.
 *
 * fn 0x000A20 first clears the count of every flagged square, then this
 * function walks the flagged squares in scan order and gives one bomb to each
 * orthogonal neighbour. The owner used is the owner at the moment that square
 * is reached, so a square that receives bombs earlier in the same generation
 * distributes the new owner.
 */
export function explodeGeneration(board: Cell[]): number[] {
  const exploded: number[] = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i].critical) {
      board[i].count = 0;
      exploded.push(i);
    }
  }
  for (let r = 0; r < BOARD_R; r++) {
    for (let c = 0; c < BOARD_C; c++) {
      const cell = board[cellIndex(r, c)];
      if (!cell.critical) continue;
      const owner = cell.owner;
      for (const [dr, dc] of NEIGHBOURS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= BOARD_R || nc < 0 || nc >= BOARD_C) continue;
        const neighbour = board[cellIndex(nr, nc)];
        neighbour.count += 1;
        neighbour.owner = owner;
      }
      // 0x00000BDC: an exploded square that received nothing during this
      // generation becomes empty. If it received a bomb earlier in the same
      // pass it keeps the count and the new owner.
      if (cell.count === 0) cell.owner = 0;
    }
  }
  return exploded;
}

/**
 * Place one bomb and run the cascade, exactly as export_20 + export_17 +
 * export_19 do. Used by the computer's search, where the display is untouched.
 */
export function applyMoveCascade(
  board: Cell[],
  r: number,
  c: number,
  owner: 1 | 2
): void {
  const cell = board[cellIndex(r, c)];
  cell.count += 1;
  cell.owner = owner;
  let detection = detectCriticals(board);
  while (detection.critical) {
    explodeGeneration(board);
    detection = detectCriticals(board);
  }
}

/** fn 0x0000C0: positional evaluation from the computer's point of view. */
export function evaluate(board: Cell[]): number {
  let human = 0;
  let computer = 0;
  let sum = 0;
  for (const cell of board) {
    if (cell.owner === HUMAN) {
      human++;
      sum -= cell.value;
    } else if (cell.owner === COMPUTER) {
      computer++;
      sum += cell.value;
    }
  }
  let score = sum + (CELL_COUNT - human) * 5 + computer;
  if (human === 0) score = SCORE_WIN;
  if (computer === 0) score = SCORE_LOSS;
  return score;
}

interface SuggestionResult {
  score: number;
  suggestion: Move;
}

/**
 * fn 0x000126: deepest ply, human reply (minimising). Returns -22222 as soon
 * as a reply wipes the computer out.
 */
function humanDeepReply(board: Cell[]): number {
  const base = cloneBoard(board);
  let best = SEARCH_MAX;
  for (let r = 0; r < BOARD_R; r++) {
    for (let c = 0; c < BOARD_C; c++) {
      if (base[cellIndex(r, c)].owner === COMPUTER) continue;
      const next = cloneBoard(base);
      applyMoveCascade(next, r, c, HUMAN);
      const score = evaluate(next);
      if (score < best) best = score;
      if (best === SCORE_LOSS) return SCORE_LOSS;
    }
  }
  return best;
}

/**
 * fn 0x0001B8: third ply, computer reply (maximising). Returns +22222 as soon
 * as it finds a winning reply.
 */
function computerBestReply(board: Cell[], level: number): number {
  const base = cloneBoard(board);
  let best = SEARCH_MIN;
  for (let r = 0; r < BOARD_R; r++) {
    for (let c = 0; c < BOARD_C; c++) {
      if (base[cellIndex(r, c)].owner === HUMAN) continue;
      const next = cloneBoard(base);
      applyMoveCascade(next, r, c, COMPUTER);
      let score = evaluate(next);
      if (score !== SCORE_WIN && level > 2) score = humanDeepReply(next);
      if (score > best) best = score;
      if (best === SCORE_WIN) return SCORE_WIN;
    }
  }
  return best;
}

/**
 * fn 0x00027C: second ply, human reply (minimising). Records the human's best
 * reply in the global suggestion point (FA88/FA8A) whenever a new minimum is
 * found.
 */
function humanBestReply(
  board: Cell[],
  level: number,
  suggestion: Move
): SuggestionResult {
  const base = cloneBoard(board);
  let best = SEARCH_MAX;
  let suggested: Move = { ...suggestion };
  for (let r = 0; r < BOARD_R; r++) {
    for (let c = 0; c < BOARD_C; c++) {
      if (base[cellIndex(r, c)].owner === COMPUTER) continue;
      const next = cloneBoard(base);
      applyMoveCascade(next, r, c, HUMAN);
      let score = evaluate(next);
      if (score !== SCORE_WIN && level > 1) {
        score = computerBestReply(next, level);
      }
      if (score < best) {
        best = score;
        suggested = { r, c };
      }
      if (best === SCORE_LOSS)
        return { score: SCORE_LOSS, suggestion: suggested };
    }
  }
  return { score: best, suggestion: suggested };
}

/**
 * export_23 (0x000348): pick the computer's move.
 *
 * Scans r (outside) then c (inside), applies a trial bomb, evaluates, runs the
 * human's reply when the level allows it, and keeps the first strictly better
 * move. The suggestion returned is the human reply recorded for the chosen
 * move (or the previous suggestion for level 0).
 */
export function chooseComputerMove(
  board: Cell[],
  level: number,
  suggestion: Move
): Choice {
  const base = cloneBoard(board);
  let best = SEARCH_MIN;
  let bestR = 0;
  let bestC = 0;
  let globalSuggestion: Move = { ...suggestion };
  let bestSuggestion: Move = { ...suggestion };

  search: for (let r = 0; r < BOARD_R; r++) {
    for (let c = 0; c < BOARD_C; c++) {
      if (base[cellIndex(r, c)].owner === HUMAN) continue;
      const next = cloneBoard(base);
      applyMoveCascade(next, r, c, COMPUTER);
      let score = evaluate(next);
      if (score !== SCORE_WIN && level > 0) {
        const reply = humanBestReply(next, level, globalSuggestion);
        score = reply.score;
        globalSuggestion = reply.suggestion;
      }
      if (score > best) {
        best = score;
        bestR = r;
        bestC = c;
        bestSuggestion = { ...globalSuggestion };
        // 0x0000041E: a winning move ends the scan.
        if (best === SCORE_WIN) break search;
      }
    }
  }
  return { r: bestR, c: bestC, score: best, suggestion: bestSuggestion };
}

/**
 * export_21 (0x000D18): "Suggest Move". Returns the square to flash, or null
 * when the suggestion is not usable (computer-owned square).
 */
export function suggestedCell(board: Cell[], suggestion: Move): Move | null {
  const { r, c } = suggestion;
  if (r < 0 || r >= BOARD_R || c < 0 || c >= BOARD_C) return null;
  if (board[cellIndex(r, c)].owner === COMPUTER) return null;
  return { r, c };
}

export type GamePhase = 'playing' | 'over';

export interface GameSnapshot {
  board: Cell[];
  backup: Cell[];
  turn: 1 | 2;
  running: boolean;
  winner: 0 | 1 | 2;
  moveMade: boolean;
  moveSoundPending: boolean;
  criticalExists: boolean;
  explosionMode: boolean;
  suggestion: Move;
  level: number;
  sound: boolean;
  color: boolean;
  humanFirst: boolean;
}

export function createGame(level = 1): GameSnapshot {
  return {
    board: createBoard(),
    backup: createBoard(),
    turn: HUMAN,
    running: true,
    winner: 0,
    moveMade: false,
    moveSoundPending: false,
    criticalExists: false,
    explosionMode: false,
    suggestion: { r: 0, c: 4 },
    level,
    sound: true,
    color: false,
    humanFirst: true,
  };
}

/** export_40 (0x0002C0): File > New Game resets the playfield. */
export function newGame(state: GameSnapshot): { opening: Move | null } {
  clearBoard(state.board);
  state.running = true;
  state.winner = 0;
  state.explosionMode = false;
  state.moveSoundPending = false;
  state.turn = HUMAN;
  state.moveMade = false;
  state.criticalExists = false;
  state.suggestion = { r: 0, c: 4 };

  if (!state.humanFirst) {
    // export_40 sets the turn to the computer and calls export_20 at (0,0).
    // The caller runs the same placement pulse the normal computer move gets,
    // then commits it with commitMove(state, 0, 0).
    state.turn = COMPUTER;
    return { opening: { r: 0, c: 0 } };
  }
  return { opening: null };
}

/** export_20 (0x000C72): place the current player's bomb on the given square. */
export function commitMove(state: GameSnapshot, r: number, c: number): void {
  // The click sound is played on the next redraw; moveSoundPending tracks it.
  if (state.turn !== COMPUTER) {
    // The original saves the board only for the human's moves (0x000CAC).
    state.backup = cloneBoard(state.board);
  }
  const cell = state.board[cellIndex(r, c)];
  cell.count += 1;
  cell.owner = state.turn;
  state.moveSoundPending = true;
  const detection = detectCriticals(state.board);
  state.criticalExists = detection.critical;
  state.moveMade = true;
}

/**
 * export_32 (0x000174) turn bookkeeping. Returns true when the turn changed.
 * The caller runs the computer's move separately because the search is slow.
 */
export function advanceTurn(state: GameSnapshot): boolean {
  if (!state.running || state.criticalExists || !state.moveMade) return false;
  state.turn = state.turn === HUMAN ? COMPUTER : HUMAN;
  state.moveMade = false;
  return true;
}

/** export_14 (0x0006D0) + Edit > Undo: restore the board saved before the human move. */
export function undo(state: GameSnapshot): boolean {
  // The original restores the board, sets running = 1 and redraws. It does not
  // clear the move-made flag or the cached critical flag; the next poll acts on
  // them. Keep that quirk for fidelity.
  state.board = cloneBoard(state.backup);
  state.running = true;
  state.winner = 0;
  return true;
}

/** fn 0x000462: Suggest Move is only enabled on levels 2 and 3, on the human's turn. */
export function suggestEnabled(state: GameSnapshot): boolean {
  return state.level > 0 && state.turn === HUMAN && state.running;
}

/** Save/resume support (a port addition; the original had no persistence). */
export function serializeGame(state: GameSnapshot): string {
  return JSON.stringify(state);
}

export function deserializeGame(raw: string): GameSnapshot | null {
  try {
    const data = JSON.parse(raw) as Partial<GameSnapshot>;
    if (
      !Array.isArray(data.board) ||
      data.board.length !== CELL_COUNT ||
      !Array.isArray(data.backup) ||
      data.backup.length !== CELL_COUNT
    ) {
      return null;
    }
    const game = createGame(typeof data.level === 'number' ? data.level : 1);
    game.board = data.board.map(sanitiseCell);
    game.backup = data.backup.map(sanitiseCell);
    game.turn = data.turn === COMPUTER ? COMPUTER : HUMAN;
    game.running = data.running !== false;
    game.winner = data.winner === 1 || data.winner === 2 ? data.winner : 0;
    game.moveMade = data.moveMade === true;
    game.moveSoundPending = data.moveSoundPending === true;
    game.criticalExists = data.criticalExists === true;
    game.explosionMode = data.explosionMode === true;
    game.suggestion = sanitiseMove(data.suggestion);
    game.sound = data.sound !== false;
    game.color = data.color === true;
    game.humanFirst = data.humanFirst !== false;
    return game;
  } catch {
    return null;
  }
}

function sanitiseMove(value: unknown): Move {
  const move = value as Partial<Move> | undefined;
  const r = typeof move?.r === 'number' ? Math.trunc(move.r) : 0;
  const c = typeof move?.c === 'number' ? Math.trunc(move.c) : 4;
  return {
    r: Math.max(0, Math.min(BOARD_R - 1, r)),
    c: Math.max(0, Math.min(BOARD_C - 1, c)),
  };
}

function sanitiseCell(raw: unknown, index: number): Cell {
  const source = (raw ?? {}) as Partial<Cell>;
  const r = Math.floor(index / BOARD_C);
  const c = index % BOARD_C;
  const kind = cellKind(r, c);
  return {
    count: clampInt(source.count, 0, 64, 0),
    threshold: kind.threshold,
    owner:
      source.owner === HUMAN || source.owner === COMPUTER ? source.owner : 0,
    legal: source.legal === true,
    critical: source.critical === true,
    value: kind.value,
  };
}

function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

import assert from 'node:assert/strict';
import test from 'node:test';

import { nextIdleCell } from '../src/draw.ts';
import {
  BOARD_C,
  BOARD_R,
  CELL_COUNT,
  COMPUTER,
  HUMAN,
  SCORE_LOSS,
  SCORE_WIN,
  advanceTurn,
  applyMoveCascade,
  cellIndex,
  cellKind,
  chooseComputerMove,
  clearBoard,
  cloneBoard,
  commitMove,
  createBoard,
  createGame,
  deserializeGame,
  detectCriticals,
  evaluate,
  explodeGeneration,
  isCorner,
  isEdge,
  newGame,
  serializeGame,
  suggestedCell,
  undo,
  updateLegalFlags,
  winnerOf,
} from '../src/engine.ts';

function bomb(
  board: ReturnType<typeof createBoard>,
  r: number,
  c: number,
  owner: 1 | 2,
  count: number
) {
  const cell = board[cellIndex(r, c)];
  cell.owner = owner;
  cell.count = count;
}

test('board layout matches the 68K cell table', () => {
  const board = createBoard();
  assert.equal(board.length, CELL_COUNT);
  assert.equal(CELL_COUNT, 30);

  assert.deepEqual(cellKind(0, 0), { threshold: 2, value: 3 });
  assert.deepEqual(cellKind(0, 4), { threshold: 2, value: 3 });
  assert.deepEqual(cellKind(5, 0), { threshold: 2, value: 3 });
  assert.deepEqual(cellKind(5, 4), { threshold: 2, value: 3 });
  assert.deepEqual(cellKind(0, 2), { threshold: 3, value: 1 });
  assert.deepEqual(cellKind(2, 0), { threshold: 3, value: 1 });
  assert.deepEqual(cellKind(2, 2), { threshold: 4, value: 0 });
  assert.equal(isCorner(0, 0), true);
  assert.equal(isCorner(2, 2), false);
  assert.equal(isEdge(0, 2), true);
  assert.equal(isEdge(2, 2), false);
  assert.equal(BOARD_R, 6);
  assert.equal(BOARD_C, 5);
});

test('winner check requires more than one square', () => {
  const board = createBoard();
  assert.equal(winnerOf(board), 0);

  bomb(board, 0, 0, HUMAN, 1);
  assert.equal(winnerOf(board), 0);

  // Two squares versus none is a win for the side that still has squares.
  bomb(board, 1, 0, HUMAN, 1);
  assert.equal(winnerOf(board), 1);

  clearBoard(board);
  bomb(board, 0, 0, COMPUTER, 1);
  bomb(board, 1, 1, COMPUTER, 1);
  assert.equal(winnerOf(board), 2);

  clearBoard(board);
  bomb(board, 0, 0, COMPUTER, 1);
  assert.equal(winnerOf(board), 0);
});

test('evaluation uses the original positional weights and sentinels', () => {
  const board = createBoard();
  // One human corner (-3), one computer interior (0):
  // (30 - 1) * 5 + 1 - 3 = 143
  bomb(board, 0, 0, HUMAN, 1);
  bomb(board, 2, 2, COMPUTER, 1);
  assert.equal(evaluate(board), 143);

  // Edge weight 1.
  clearBoard(board);
  bomb(board, 0, 2, HUMAN, 1);
  bomb(board, 2, 2, COMPUTER, 1);
  assert.equal(evaluate(board), 145);

  // A wiped-out side wins/loses immediately.
  clearBoard(board);
  bomb(board, 2, 2, HUMAN, 1);
  assert.equal(evaluate(board), SCORE_LOSS);
  clearBoard(board);
  bomb(board, 2, 2, COMPUTER, 1);
  assert.equal(evaluate(board), SCORE_WIN);
  clearBoard(board);
  assert.equal(evaluate(board), SCORE_LOSS);
});

test('a corner explodes at two bombs and gives one bomb to each neighbour', () => {
  const board = createBoard();
  bomb(board, 5, 4, COMPUTER, 1);
  bomb(board, 0, 0, HUMAN, 1);

  const detection = detectCriticals(board);
  assert.equal(detection.critical, false);
  assert.equal(board[cellIndex(0, 0)].critical, false);

  board[cellIndex(0, 0)].count = 2;
  const critical = detectCriticals(board);
  assert.equal(critical.critical, true);
  assert.equal(board[cellIndex(0, 0)].critical, true);

  explodeGeneration(board);
  assert.equal(board[cellIndex(0, 0)].count, 0);
  assert.equal(board[cellIndex(1, 0)].count, 1);
  assert.equal(board[cellIndex(1, 0)].owner, HUMAN);
  assert.equal(board[cellIndex(0, 1)].count, 1);
  assert.equal(board[cellIndex(0, 1)].owner, HUMAN);

  // The next detection clears the old flag and finds no new critical square.
  const after = detectCriticals(board);
  assert.equal(after.critical, false);
  assert.equal(board[cellIndex(0, 0)].critical, false);
});

test('an exploded square that received nothing becomes empty', () => {
  const board = createBoard();
  bomb(board, 5, 4, COMPUTER, 1);
  bomb(board, 0, 0, HUMAN, 2);
  detectCriticals(board);
  explodeGeneration(board);
  // 0x00000BDC: count is zero, so the owner is cleared.
  assert.equal(board[cellIndex(0, 0)].count, 0);
  assert.equal(board[cellIndex(0, 0)].owner, 0);
  // The neighbours keep the exploding owner.
  assert.equal(board[cellIndex(1, 0)].owner, HUMAN);
  assert.equal(board[cellIndex(0, 1)].owner, HUMAN);
});

test('generation owner is taken when the square is reached', () => {
  const board = createBoard();
  // Two adjacent critical squares with different owners. The first one in
  // scan order (r=2,c=2) hands its owner to the second before the second
  // explodes, so all of the second's neighbours become human-owned.
  bomb(board, 2, 2, HUMAN, 4);
  bomb(board, 2, 3, COMPUTER, 4);
  detectCriticals(board);

  explodeGeneration(board);

  // (2,3) received a human bomb from (2,2) before its turn.
  assert.equal(board[cellIndex(2, 3)].count, 1);
  assert.equal(board[cellIndex(2, 3)].owner, HUMAN);
  // Therefore its right neighbour is human-owned too.
  assert.equal(board[cellIndex(3, 3)].owner, HUMAN);
  assert.equal(board[cellIndex(3, 3)].count, 1);
  // (2,2)'s other neighbours are human-owned.
  assert.equal(board[cellIndex(1, 2)].owner, HUMAN);
  assert.equal(board[cellIndex(2, 1)].owner, HUMAN);
  assert.equal(board[cellIndex(3, 2)].owner, HUMAN);
});

test('detect stops at a winner and leaves the flags alone', () => {
  const board = createBoard();
  bomb(board, 0, 0, COMPUTER, 1);
  bomb(board, 1, 1, COMPUTER, 1);
  bomb(board, 2, 2, COMPUTER, 4);
  board[cellIndex(2, 2)].critical = true;

  const detection = detectCriticals(board);
  assert.equal(detection.winner, COMPUTER);
  assert.equal(detection.critical, false);
  // Early exit: the stale per-cell flag was not cleared.
  assert.equal(board[cellIndex(2, 2)].critical, true);
});

test('a cascade stops as soon as one side is wiped out', () => {
  const board = createBoard();
  // Human has exactly one square at (0,0). Computer at (1,0) has two bombs and
  // needs one more to explode and take the human square with it.
  bomb(board, 0, 0, HUMAN, 1);
  bomb(board, 1, 0, COMPUTER, 2);

  applyMoveCascade(board, 1, 0, COMPUTER);

  assert.equal(winnerOf(board), COMPUTER);
  assert.equal(board[cellIndex(0, 0)].owner, COMPUTER);
  assert.equal(evaluate(board), SCORE_WIN);
});

test('computer opens at (0,0) on an empty board and prefers a forced win', () => {
  const empty = createBoard();
  const opening = chooseComputerMove(empty, 0, { r: 0, c: 4 });
  assert.deepEqual({ r: opening.r, c: opening.c }, { r: 0, c: 0 });
  assert.equal(opening.score, SCORE_WIN);

  const board = createBoard();
  bomb(board, 0, 0, HUMAN, 1);
  bomb(board, 1, 0, COMPUTER, 2);
  for (const level of [0, 1, 2]) {
    const choice = chooseComputerMove(board, level, { r: 0, c: 4 });
    assert.deepEqual(
      { r: choice.r, c: choice.c },
      { r: 1, c: 0 },
      `level ${level} should find the winning move`
    );
    assert.equal(choice.score, SCORE_WIN);
  }
});

test('search is deterministic and only suggests playable human squares', () => {
  const board = createBoard();
  bomb(board, 0, 3, HUMAN, 1);
  bomb(board, 1, 1, COMPUTER, 1);
  bomb(board, 2, 2, COMPUTER, 2);
  bomb(board, 3, 0, HUMAN, 1);
  bomb(board, 4, 4, COMPUTER, 1);
  bomb(board, 5, 2, HUMAN, 2);

  const first = chooseComputerMove(board, 2, { r: 0, c: 4 });
  const second = chooseComputerMove(board, 2, { r: 0, c: 4 });
  assert.deepEqual(first, second);

  const target = suggestedCell(board, first.suggestion);
  assert.notEqual(target, null);
  if (target) {
    assert.notEqual(board[cellIndex(target.r, target.c)].owner, COMPUTER);
  }
});

test('level 3 search snapshot on a fixed mid-game position', () => {
  const board = createBoard();
  bomb(board, 0, 3, HUMAN, 1);
  bomb(board, 1, 1, COMPUTER, 1);
  bomb(board, 2, 2, COMPUTER, 2);
  bomb(board, 3, 0, HUMAN, 1);
  bomb(board, 4, 4, COMPUTER, 1);
  bomb(board, 5, 2, HUMAN, 2);

  const choice = chooseComputerMove(board, 2, { r: 0, c: 4 });
  assert.deepEqual(choice, {
    r: 0,
    c: 4,
    score: 135,
    suggestion: { r: 5, c: 2 },
  });
});

test('new game clears the board and honours Human Plays First', () => {
  const game = createGame(2);
  bomb(game.board, 2, 2, HUMAN, 3);
  game.turn = COMPUTER;
  game.running = false;
  game.humanFirst = true;
  newGame(game);
  assert.equal(
    game.board.every((cell) => cell.count === 0),
    true
  );
  assert.equal(game.turn, HUMAN);
  assert.equal(game.running, true);
  assert.equal(game.level, 2);
  assert.deepEqual(game.suggestion, { r: 0, c: 4 });

  game.humanFirst = false;
  const result = newGame(game);
  assert.deepEqual(result.opening, { r: 0, c: 0 });
  assert.equal(game.turn, COMPUTER);
  // The caller runs the placement pulse and then commits the opening move.
  commitMove(game, 0, 0);
  assert.equal(game.board[cellIndex(0, 0)].count, 1);
  assert.equal(game.board[cellIndex(0, 0)].owner, COMPUTER);
  assert.equal(game.moveMade, true);
});

test('human moves are saved for undo, computer moves are not', () => {
  const game = createGame(1);
  game.turn = HUMAN;
  commitMove(game, 0, 0);
  assert.equal(game.board[cellIndex(0, 0)].owner, HUMAN);
  assert.equal(game.backup[cellIndex(0, 0)].count, 0);
  assert.equal(game.moveSoundPending, true);

  game.criticalExists = false;
  assert.equal(advanceTurn(game), true);
  assert.equal(game.turn, COMPUTER);

  commitMove(game, 1, 1);
  assert.equal(game.board[cellIndex(1, 1)].owner, COMPUTER);
  assert.equal(game.backup[cellIndex(1, 1)].count, 0);

  assert.equal(undo(game), true);
  assert.equal(game.board[cellIndex(0, 0)].owner, 0);
  assert.equal(game.board[cellIndex(1, 1)].owner, 0);
  assert.equal(game.running, true);
});

test('legal placement flags follow the current player', () => {
  const board = createBoard();
  bomb(board, 0, 0, HUMAN, 2);
  bomb(board, 0, 1, COMPUTER, 1);
  updateLegalFlags(board, HUMAN);
  assert.equal(board[cellIndex(0, 0)].legal, true);
  assert.equal(board[cellIndex(0, 1)].legal, false);
  assert.equal(board[cellIndex(2, 2)].legal, true);
  updateLegalFlags(board, COMPUTER);
  assert.equal(board[cellIndex(0, 0)].legal, false);
  assert.equal(board[cellIndex(0, 1)].legal, true);
});

test('snapshot round-trips through the save format', () => {
  const game = createGame(2);
  bomb(game.board, 2, 2, HUMAN, 3);
  bomb(game.board, 3, 1, COMPUTER, 2);
  game.turn = COMPUTER;
  game.moveMade = true;
  game.suggestion = { r: 4, c: 2 };
  game.color = true;
  game.sound = false;
  const restored = deserializeGame(serializeGame(game));
  assert.notEqual(restored, null);
  assert.deepEqual(restored, game);
  assert.equal(deserializeGame('{"board":[]}'), null);
});

test('idle attract scan runs left to right before moving down', () => {
  const board = createBoard();
  bomb(board, 0, 0, HUMAN, 1);
  bomb(board, 1, 0, HUMAN, 1);
  bomb(board, 2, 0, HUMAN, 1);
  bomb(board, 5, 0, HUMAN, 1);
  bomb(board, 0, 1, HUMAN, 1);

  let from = 0;
  const cells: Array<[number, number]> = [];
  for (let i = 0; i < 5; i++) {
    const next = nextIdleCell(board, from);
    assert.notEqual(next, null);
    if (!next) break;
    cells.push([Math.floor(next.index / BOARD_C), next.index % BOARD_C]);
    from = next.next;
  }
  assert.deepEqual(cells, [
    [0, 0],
    [1, 0],
    [2, 0],
    [5, 0],
    [0, 1],
  ]);
});

test('cloning a board is deep', () => {
  const board = createBoard();
  const copy = cloneBoard(board);
  copy[0].count = 9;
  assert.equal(board[0].count, 0);
});

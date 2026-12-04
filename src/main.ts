import './style.css';

import { loadAssets, loadManifest, resolveAsset } from './assets.ts';
import type { Assets } from './assets.ts';
import { createRenderer, nextIdleCell } from './draw.ts';
import type { Flash } from './draw.ts';
import { ExplosionRotation, SoundPlayer } from './sound.ts';
import { initUI } from './ui.ts';
import type { UIActions, UI } from './ui.ts';
import { loadSave, loadSettings, clearSave, writeSave } from './settings.ts';
import {
  BOARD_C,
  BOARD_R,
  COMPUTER,
  HUMAN,
  SCORE_WIN,
  advanceTurn,
  cellIndex,
  chooseComputerMove,
  clearBoard,
  cloneBoard,
  commitMove,
  createGame,
  deserializeGame,
  detectCriticals,
  explodeGeneration,
  newGame,
  serializeGame,
  suggestEnabled,
  suggestedCell,
  undo,
  updateLegalFlags,
  winnerOf,
} from './engine.ts';
import type { GameSnapshot, Move } from './engine.ts';

const TICK_MS = 1000 / 60;
// One cascade generation per step. The original has no explicit Delay in the
// explosion path: the next generation waits for the Window Manager update /
// redraw cycle. CODE 5's animation delay unit is 10 ticks (the 0x95A pulse and
// the 0x1144 idle flash). The cascade uses 4.5 units per generation (~750 ms)
// so it reads as distinct explosions on modern hardware; the AI pulse and
// idle attract loop keep the original 10-tick timing.
const EXPLOSION_STEP_TICKS = 45;
const FLASH_TICKS = 45;
const IDLE_FLASH_TICKS = 10;
const PULSE_TICKS = 10;
const PULSE_REPS = 3;

interface PulseAnim {
  r: number;
  c: number;
  owner: 1 | 2;
  extra: boolean;
  ticks: number;
  reps: number;
  onDone?: () => void;
}

interface CriticalMassDebug {
  getState(): unknown;
  getBoard(): unknown;
  newGame(): void;
  place(r: number, c: number): boolean;
  undo(): void;
  suggest(): void;
  toggleSound(): void;
  toggleColor(): void;
  toggleHumanFirst(): void;
  setLevel(level: number): void;
  setBoard(
    cells: Array<{ r: number; c: number; count: number; owner: 0 | 1 | 2 }>
  ): void;
  setTurn(turn: 1 | 2): void;
  getSounds(): Array<{ id: string; at: number }>;
  getFlashes(): Array<{ r: number; c: number; ticks: number }>;
}

async function boot(): Promise<void> {
  const { settings, setSetting } = loadSettings();
  let ui: UI | null = null;
  let game: GameSnapshot = createGame(settings.level);
  let assets: Assets | null = null;
  let thinking = false;
  let pulse: PulseAnim | null = null;
  const flashes = new Map<number, Flash>();
  let hover: Move | null = null;
  let idleTimer = 0;
  let idleIndex = 1;
  let explosionStepTicks = 0;
  let generation = 0;
  let saveTimer: number | null = null;
  let resumedFromSave = false;
  let panelTimer = 0;
  let sidePanelHovered = false;
  const sidePanelWrapper = document.getElementById('sidePanelWrapper');
  const mobileUndo = document.getElementById(
    'mobileUndo'
  ) as HTMLButtonElement | null;
  const mobileMenu = document.getElementById(
    'mobileMenu'
  ) as HTMLButtonElement | null;

  const syncMenuReservation = () => {
    if (!sidePanelWrapper) return;
    document.body.classList.toggle(
      'menu-hidden',
      sidePanelWrapper.classList.contains('collapsed') &&
        !sidePanelWrapper.classList.contains('menu-peek')
    );
  };

  const setMenuPeek = (peek: boolean) => {
    if (!sidePanelWrapper) return;
    sidePanelWrapper.classList.toggle(
      'menu-peek',
      peek && sidePanelWrapper.classList.contains('collapsed-interactive')
    );
    syncMenuReservation();
  };

  const setMenuCollapsed = (collapsed: boolean) => {
    if (!sidePanelWrapper) return;
    if (panelTimer) {
      window.clearTimeout(panelTimer);
      panelTimer = 0;
    }
    sidePanelWrapper.classList.toggle('collapsed', collapsed);
    sidePanelWrapper.classList.remove('collapsed-interactive');
    setMenuPeek(false);
    syncMenuReservation();
    if (collapsed) {
      panelTimer = window.setTimeout(() => {
        if (sidePanelWrapper.classList.contains('collapsed')) {
          sidePanelWrapper.classList.add('collapsed-interactive');
          setMenuPeek(sidePanelHovered);
          syncMenuReservation();
        }
      }, 300);
    }
  };

  const closeMobileMenu = () => {
    document.body.classList.remove('mobile-controls-expanded');
  };

  const syncMobileControls = () => {
    if (!mobileUndo) return;
    mobileUndo.disabled =
      thinking || pulse !== null || (ui?.isModalOpen() ?? false);
  };

  const setLoadProgress = (fraction: number, label: string) => {
    if (ui) {
      ui.setLoading(fraction, label);
      return;
    }
    const fill = document.getElementById('load-fill');
    const text = document.getElementById('load-label');
    if (fill) fill.style.width = `${Math.round(fraction * 100)}%`;
    if (text) text.textContent = label;
  };

  setLoadProgress(0.02, 'Reading resources');
  const { manifest, manifestUrl } = await loadManifest();
  setLoadProgress(0.06, 'Loading pictures');
  assets = await loadAssets(manifest, manifestUrl, setLoadProgress);

  const sound = new SoundPlayer(assets);
  const explosions = new ExplosionRotation(manifest.sounds.explosions);
  const renderer = createRenderer(
    document.getElementById('gameCanvas') as HTMLCanvasElement,
    assets
  );

  const bombCursor = `url("${resolveAsset('assets/cursor-bomb.png')}") ${assets.cursor.hotspotX} ${assets.cursor.hotspotY}, crosshair`;

  const saved = loadSave();
  if (saved) {
    const restored = deserializeGame(saved);
    if (restored) {
      game = restored;
      resumedFromSave = true;
    }
  }

  // The option menu state lives in the game; the persisted settings are the
  // user's latest choices, so apply them after a restore.
  game.sound = settings.sound;
  game.color = settings.color;
  game.humanFirst = settings.humanFirst;
  game.level = settings.level;
  sound.setEnabled(settings.sound);

  updateLegalFlags(game.board, game.turn);
  if (resumedFromSave && !game.running) clearSave();

  const uiState = () => ({
    game,
    thinking,
    pulse: pulse !== null,
    suggestEnabled: suggestEnabled(game),
  });

  const updateUI = () => {
    ui?.update(uiState());
    syncMobileControls();
  };

  const render = () => {
    renderer.draw({
      board: game.board,
      color: game.color,
      pulse: pulse
        ? {
            r: pulse.r,
            c: pulse.c,
            owner: pulse.owner,
            showExtra: pulse.extra,
          }
        : null,
      flashes,
    });
    updateCursor();
  };

  const humanCanAct = () =>
    game.running &&
    game.turn === HUMAN &&
    !game.criticalExists &&
    !game.moveMade &&
    !thinking &&
    !pulse &&
    !ui?.isModalOpen();

  const legalCell = (r: number, c: number): boolean => {
    if (r < 0 || r >= BOARD_R || c < 0 || c >= BOARD_C) return false;
    const cell = game.board[cellIndex(r, c)];
    return cell.count === 0 || cell.owner === game.turn;
  };

  const updateCursor = () => {
    if (!ui) return;
    const canvas = ui.canvas;
    if (thinking) {
      canvas.style.cursor = 'progress';
      return;
    }
    if (humanCanAct() && hover && legalCell(hover.r, hover.c)) {
      canvas.style.cursor = bombCursor;
    } else {
      canvas.style.cursor = 'default';
    }
  };

  const cellAtClient = (clientX: number, clientY: number): Move | null => {
    const canvas = ui?.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = ((clientX - rect.left) * 360) / rect.width;
    const y = ((clientY - rect.top) * 300) / rect.height;
    if (x < 0 || x >= 360 || y < 0 || y >= 300) return null;
    const r = Math.floor(x / 60);
    const c = Math.floor(y / 60);
    if (r < 0 || r >= BOARD_R || c < 0 || c >= BOARD_C) return null;
    return { r, c };
  };

  const playPendingClick = () => {
    if (!game.moveSoundPending) return;
    game.moveSoundPending = false;
    if (game.sound) sound.play(manifest.sounds.move);
  };

  const saveNow = () => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    const empty = game.board.every((cell) => cell.count === 0);
    if (!game.running || (empty && !game.moveMade)) {
      clearSave();
      return;
    }
    writeSave(serializeGame(game));
  };

  const queueSave = () => {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      saveNow();
    }, 250);
  };

  const startPulse = (
    r: number,
    c: number,
    owner: 1 | 2,
    onDone?: () => void
  ) => {
    pulse = {
      r,
      c,
      owner,
      extra: true,
      ticks: PULSE_TICKS,
      reps: PULSE_REPS,
      onDone,
    };
    updateUI();
  };

  const tickPulse = () => {
    if (!pulse) return;
    pulse.ticks--;
    if (pulse.ticks > 0) return;
    if (pulse.extra) {
      pulse.extra = false;
      pulse.ticks = PULSE_TICKS;
      return;
    }
    pulse.reps--;
    if (pulse.reps > 0) {
      pulse.extra = true;
      pulse.ticks = PULSE_TICKS;
      return;
    }
    const done = pulse.onDone;
    pulse = null;
    updateUI();
    done?.();
  };

  const tickFlashes = () => {
    if (flashes.size === 0) return;
    for (const [index, flash] of flashes) {
      if (flash.ticks <= 1) flashes.delete(index);
      else flashes.set(index, { ...flash, ticks: flash.ticks - 1 });
    }
  };

  const startComputerTurn = () => {
    if (
      thinking ||
      pulse ||
      !game.running ||
      game.turn !== COMPUTER ||
      game.criticalExists ||
      game.moveMade
    ) {
      return;
    }
    thinking = true;
    const myGeneration = generation;
    updateUI();
    render();
    window.setTimeout(() => {
      if (myGeneration !== generation) {
        thinking = false;
        updateUI();
        return;
      }
      const choice = chooseComputerMove(
        game.board,
        game.level,
        game.suggestion
      );
      thinking = false;
      if (
        ui?.isModalOpen() ||
        !game.running ||
        game.turn !== COMPUTER ||
        game.moveMade
      ) {
        updateUI();
        return;
      }
      game.suggestion = choice.suggestion;
      if (game.sound && choice.score === SCORE_WIN) {
        sound.play(manifest.sounds.win);
      }
      updateUI();
      startPulse(choice.r, choice.c, COMPUTER, () => {
        commitMove(game, choice.r, choice.c);
        playPendingClick();
        updateLegalFlags(game.board, game.turn);
        updateUI();
        queueSave();
      });
    }, 0);
  };

  const tick = () => {
    if (ui?.isModalOpen()) return;
    if (pulse) {
      tickPulse();
      tickFlashes();
      return;
    }
    if (thinking) {
      tickFlashes();
      return;
    }

    playPendingClick();

    if (game.running) {
      const winner = winnerOf(game.board);
      if (winner !== 0) {
        game.running = false;
        game.winner = winner;
        clearSave();
        setMenuCollapsed(false);
        updateUI();
      }
    }

    if (explosionStepTicks > 0) {
      explosionStepTicks--;
      tickFlashes();
      return;
    }

    let explodedThisTick = false;
    if (game.criticalExists) {
      game.explosionMode = true;
      // The original inverts the screen before the redraw clears the bombs,
      // so the flash shows the old contents of the square.
      const snapshots = new Map<number, Flash>();
      for (let i = 0; i < game.board.length; i++) {
        const cell = game.board[i];
        if (cell.critical) {
          snapshots.set(i, {
            ticks: FLASH_TICKS,
            count: cell.count,
            owner: cell.owner,
          });
        }
      }
      const exploded = explodeGeneration(game.board);
      for (const index of exploded) {
        const snapshot = snapshots.get(index);
        if (snapshot) flashes.set(index, snapshot);
      }
      if (game.sound) {
        const id = explosions.next();
        if (id !== null) sound.play(id);
      }
      const detection = detectCriticals(game.board);
      game.criticalExists = detection.critical;
      explodedThisTick = true;
      explosionStepTicks = EXPLOSION_STEP_TICKS - 1;
      updateUI();
    }

    if (
      !explodedThisTick &&
      game.running &&
      !game.criticalExists &&
      game.moveMade
    ) {
      advanceTurn(game);
      updateLegalFlags(game.board, game.turn);
      updateUI();
      queueSave();
    }

    if (
      !explodedThisTick &&
      game.running &&
      game.turn === COMPUTER &&
      !game.criticalExists &&
      !game.moveMade
    ) {
      startComputerTurn();
    }

    if (!game.running && !explodedThisTick) {
      if (idleTimer > 0) {
        idleTimer--;
      } else {
        const next = nextIdleCell(game.board, idleIndex);
        if (next) {
          const cell = game.board[next.index];
          flashes.set(next.index, {
            ticks: IDLE_FLASH_TICKS,
            count: cell.count,
            owner: cell.owner,
          });
          idleIndex = next.next;
          idleTimer = IDLE_FLASH_TICKS;
        }
      }
    }

    tickFlashes();
  };

  const tryPlace = (clientX: number, clientY: number): boolean => {
    if (!humanCanAct()) return false;
    const target = cellAtClient(clientX, clientY);
    if (!target) return false;
    if (!legalCell(target.r, target.c)) return false;
    commitMove(game, target.r, target.c);
    hover = null;
    playPendingClick();
    updateLegalFlags(game.board, game.turn);
    updateUI();
    queueSave();
    return true;
  };

  const placeCell = (r: number, c: number): boolean => {
    if (!humanCanAct()) return false;
    if (!legalCell(r, c)) return false;
    commitMove(game, r, c);
    hover = null;
    playPendingClick();
    updateLegalFlags(game.board, game.turn);
    updateUI();
    queueSave();
    return true;
  };

  const doUndo = () => {
    if (thinking || pulse || ui?.isModalOpen()) return;
    undo(game);
    setMenuCollapsed(true);
    hover = null;
    flashes.clear();
    pulse = null;
    idleTimer = 0;
    explosionStepTicks = 0;
    updateLegalFlags(game.board, game.turn);
    if (game.sound) sound.play(manifest.sounds.undo);
    updateUI();
    saveNow();
  };

  const doSuggest = () => {
    if (thinking || pulse || ui?.isModalOpen() || !suggestEnabled(game)) {
      return;
    }
    const target = suggestedCell(game.board, game.suggestion);
    if (!target) return;
    startPulse(target.r, target.c, HUMAN);
  };

  const startNewGame = async (confirmFirst: boolean) => {
    if (thinking || pulse) return;
    if (confirmFirst && game.running && game.winner === 0) {
      if (game.sound) sound.play(manifest.sounds.alert);
      const ok = await ui!.confirmAbort();
      if (!ok) return;
    }
    generation++;
    thinking = false;
    pulse = null;
    flashes.clear();
    hover = null;
    idleTimer = 0;
    explosionStepTicks = 0;
    const { opening } = newGame(game);
    setMenuCollapsed(true);
    closeMobileMenu();
    updateLegalFlags(game.board, game.turn);
    clearSave();
    updateUI();
    if (opening) {
      startPulse(opening.r, opening.c, COMPUTER, () => {
        commitMove(game, opening.r, opening.c);
        playPendingClick();
        updateLegalFlags(game.board, game.turn);
        updateUI();
        queueSave();
      });
    }
  };

  const toggleSound = () => {
    settings.sound = !settings.sound;
    setSetting('sound', settings.sound);
    game.sound = settings.sound;
    sound.setEnabled(settings.sound);
    updateUI();
  };

  const toggleColor = () => {
    settings.color = !settings.color;
    setSetting('color', settings.color);
    game.color = settings.color;
    updateUI();
  };

  const toggleHumanFirst = () => {
    settings.humanFirst = !settings.humanFirst;
    setSetting('humanFirst', settings.humanFirst);
    game.humanFirst = settings.humanFirst;
    updateUI();
  };

  const actions: UIActions = {
    newGame: () => {
      closeMobileMenu();
      void startNewGame(true);
    },
    undo: () => {
      closeMobileMenu();
      doUndo();
    },
    suggest: doSuggest,
    toggleSound,
    toggleColor,
    toggleHumanFirst,
    setLevel: (level: number) => {
      const clamped = Math.max(0, Math.min(2, Math.trunc(level)));
      settings.level = clamped;
      setSetting('level', clamped);
      game.level = clamped;
      updateUI();
      queueSave();
    },
    about: () => ui?.showAbout(),
  };

  mobileUndo?.addEventListener('click', () => {
    closeMobileMenu();
    doUndo();
  });
  mobileMenu?.addEventListener('click', () => {
    document.body.classList.toggle('mobile-controls-expanded');
  });
  document.addEventListener(
    'touchstart',
    (event) => {
      if (!(event.target instanceof Element)) return;
      if (
        event.target.closest('.side-panel') ||
        event.target.closest('#mobileMenu')
      )
        return;
      closeMobileMenu();
    },
    { capture: true }
  );

  ui = initUI(manifest, actions);
  setMenuCollapsed(game.running);
  document.body.classList.add('enable-transition');
  sidePanelWrapper?.addEventListener('pointerenter', () => {
    sidePanelHovered = true;
    setMenuPeek(true);
  });
  sidePanelWrapper?.addEventListener('pointerleave', () => {
    sidePanelHovered = false;
    setMenuPeek(false);
  });
  for (const type of ['pointerleave', 'mouseleave']) {
    document.addEventListener(type, () => {
      sidePanelHovered = false;
      setMenuPeek(false);
    });
  }
  window.addEventListener('blur', () => {
    sidePanelHovered = false;
    setMenuPeek(false);
  });
  updateUI();

  // Sound buffers are decoded in the background; the first gesture resumes the
  // AudioContext. A failure is non-fatal.
  void sound.load().catch((error) => {
    console.warn('Sound initialisation failed', error);
  });

  const unlockSound = () => sound.unlock();
  window.addEventListener('pointerdown', unlockSound, true);

  ui.canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    hover = cellAtClient(event.clientX, event.clientY);
    updateCursor();
  });
  ui.canvas.addEventListener('pointerleave', () => {
    hover = null;
    updateCursor();
  });

  let dragStart: { x: number; y: number } | null = null;
  ui.canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') {
      if (event.button !== 0) return;
      tryPlace(event.clientX, event.clientY);
      return;
    }
    dragStart = { x: event.clientX, y: event.clientY };
  });
  ui.canvas.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'mouse') return;
    const start = dragStart;
    dragStart = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.hypot(dx, dy) > 12) return;
    tryPlace(event.clientX, event.clientY);
  });
  ui.canvas.addEventListener('pointercancel', () => {
    dragStart = null;
  });
  ui.canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  const saveOnHide = () => {
    saveNow();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      saveOnHide();
    } else {
      updateCursor();
    }
  });
  window.addEventListener('pagehide', saveNow);
  window.addEventListener('beforeunload', saveNow);

  let lastTime = performance.now();
  let accumulator = 0;
  const frame = (now: number) => {
    const delta = Math.min(200, now - lastTime);
    lastTime = now;
    accumulator += delta;
    while (accumulator >= TICK_MS) {
      tick();
      accumulator -= TICK_MS;
    }
    render();
    requestAnimationFrame(frame);
  };

  // Make sure the title bar text is drawn with the real font before the
  // loading screen disappears.
  try {
    await document.fonts.load('bold 12px Charcoal');
    await document.fonts.load('12px Charcoal');
  } catch {
    // A font fallback is acceptable.
  }

  ui.finishLoading();
  render();
  requestAnimationFrame(frame);

  const debug: CriticalMassDebug = {
    getState: () => ({
      ...JSON.parse(serializeGame(game)),
      thinking,
      pulse: pulse !== null,
      explosionStepTicks,
    }),
    getBoard: () =>
      game.board.map((cell, index) => ({
        r: Math.floor(index / BOARD_C),
        c: index % BOARD_C,
        count: cell.count,
        owner: cell.owner,
        threshold: cell.threshold,
        value: cell.value,
        critical: cell.critical,
        legal: cell.legal,
      })),
    newGame: () => void startNewGame(false),
    place: (r: number, c: number) => placeCell(r, c),
    undo: doUndo,
    suggest: doSuggest,
    toggleSound,
    toggleColor,
    toggleHumanFirst,
    setLevel: (level: number) => actions.setLevel(level),
    setBoard: (cells) => {
      clearBoard(game.board);
      for (const cell of cells) {
        if (cell.r < 0 || cell.r >= BOARD_R || cell.c < 0 || cell.c >= BOARD_C)
          continue;
        const target = game.board[cellIndex(cell.r, cell.c)];
        target.count = Math.max(0, Math.trunc(cell.count));
        target.owner = cell.owner;
      }
      game.backup = cloneBoard(game.board);
      game.turn = HUMAN;
      game.running = true;
      game.winner = 0;
      game.moveMade = false;
      game.criticalExists = false;
      game.explosionMode = false;
      game.moveSoundPending = false;
      thinking = false;
      pulse = null;
      flashes.clear();
      generation++;
      idleTimer = 0;
      explosionStepTicks = 0;
      updateLegalFlags(game.board, game.turn);
      setMenuCollapsed(true);
      updateUI();
      queueSave();
    },
    setTurn: (turn) => {
      game.turn = turn;
      game.moveMade = false;
      game.criticalExists = false;
      game.explosionMode = false;
      game.moveSoundPending = false;
      thinking = false;
      pulse = null;
      flashes.clear();
      explosionStepTicks = 0;
      updateLegalFlags(game.board, game.turn);
      setMenuCollapsed(game.running);
      updateUI();
    },
    getSounds: () => sound.getHistory(),
    getFlashes: () =>
      Array.from(flashes.entries()).map(([index, flash]) => ({
        r: Math.floor(index / BOARD_C),
        c: index % BOARD_C,
        ticks: flash.ticks,
      })),
  };
  (window as unknown as { __criticalMass?: CriticalMassDebug }).__criticalMass =
    debug;
}

boot().catch((error: unknown) => {
  console.error(error);
  const message = error instanceof Error ? error.message : String(error);
  const errorBox = document.getElementById('load-error');
  const label = document.getElementById('load-label');
  if (errorBox) {
    errorBox.hidden = false;
    errorBox.textContent = message;
  }
  if (label) label.textContent = 'Could not start';
});

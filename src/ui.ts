import type { Manifest } from './assets.ts';
import type { GameSnapshot } from './engine.ts';

export interface UIActions {
  newGame(): void;
  undo(): void;
  suggest(): void;
  toggleSound(): void;
  toggleColor(): void;
  toggleHumanFirst(): void;
  setLevel(level: number): void;
  about(): void;
}

export interface UIState {
  game: GameSnapshot;
  thinking: boolean;
  pulse: boolean;
  suggestEnabled: boolean;
}

export interface UI {
  canvas: HTMLCanvasElement;
  update(state: UIState): void;
  setLoading(fraction: number, label: string): void;
  finishLoading(): void;
  loadingError(message: string): void;
  showAbout(): void;
  hideAbout(): void;
  confirmAbort(): Promise<boolean>;
  isModalOpen(): boolean;
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

export function initUI(manifest: Manifest, actions: UIActions): UI {
  const canvas = byId<HTMLCanvasElement>('gameCanvas');
  const newGameBtn = byId<HTMLButtonElement>('newGameBtn');
  const undoBtn = byId<HTMLButtonElement>('undoBtn');
  const suggestBtn = byId<HTMLButtonElement>('suggestBtn');
  const soundBtn = byId<HTMLButtonElement>('soundBtn');
  const soundState = byId('soundState');
  const colorBtn = byId<HTMLButtonElement>('colorBtn');
  const colorState = byId('colorState');
  const humanFirstBtn = byId<HTMLButtonElement>('humanFirstBtn');
  const humanFirstState = byId('humanFirstState');
  const levelSelect = byId<HTMLSelectElement>('levelSelect');
  const aboutBtn = byId<HTMLButtonElement>('aboutBtn');

  const aboutOverlay = byId('aboutOverlay');
  const aboutText = byId('aboutText');
  const aboutOk = byId<HTMLButtonElement>('aboutOk');
  const abortOverlay = byId('abortOverlay');
  const abortText = byId('abortText');
  const abortCancel = byId<HTMLButtonElement>('abortCancel');
  const abortOk = byId<HTMLButtonElement>('abortOk');

  const loading = byId('loading');
  const loadFill = byId('load-fill');
  const loadLabel = byId('load-label');
  const loadError = byId('load-error');

  const aboutTitle = byId('aboutTitle');
  aboutTitle.textContent = manifest.dialogs.about.text[0];
  levelSelect.replaceChildren(
    ...manifest.menus.level.map((name, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = name;
      return option;
    })
  );
  aboutText.textContent = manifest.dialogs.about.text.slice(1).join('\n');
  abortText.textContent = manifest.dialogs.abort.text;
  abortCancel.textContent = manifest.dialogs.abort.cancel;
  abortOk.textContent = manifest.dialogs.abort.ok;

  newGameBtn.addEventListener('click', actions.newGame);
  undoBtn.addEventListener('click', actions.undo);
  suggestBtn.addEventListener('click', actions.suggest);
  soundBtn.addEventListener('click', actions.toggleSound);
  colorBtn.addEventListener('click', actions.toggleColor);
  humanFirstBtn.addEventListener('click', actions.toggleHumanFirst);
  levelSelect.addEventListener('change', () => {
    actions.setLevel(Number(levelSelect.value));
  });
  aboutBtn.addEventListener('click', actions.about);

  aboutOk.addEventListener('click', () => hideAbout());

  let abortResolve: ((value: boolean) => void) | null = null;

  const resolveAbort = (value: boolean) => {
    abortOverlay.hidden = true;
    const resolve = abortResolve;
    abortResolve = null;
    resolve?.(value);
  };
  abortCancel.addEventListener('click', () => resolveAbort(false));
  abortOk.addEventListener('click', () => resolveAbort(true));

  const showAbout = () => {
    aboutOverlay.hidden = false;
    aboutOk.focus();
  };
  const hideAbout = () => {
    aboutOverlay.hidden = true;
  };

  const isModalOpen = () => !aboutOverlay.hidden || !abortOverlay.hidden;

  const confirmAbort = (): Promise<boolean> => {
    if (abortResolve) return Promise.resolve(false);
    abortOverlay.hidden = false;
    abortOk.focus();
    return new Promise<boolean>((resolve) => {
      abortResolve = resolve;
    });
  };

  const update = (state: UIState) => {
    const { game } = state;

    const busy = state.thinking || state.pulse || isModalOpen();

    newGameBtn.disabled = state.thinking || state.pulse;
    undoBtn.disabled = busy;
    suggestBtn.disabled = !state.suggestEnabled || busy;

    soundBtn.setAttribute('aria-pressed', String(game.sound));
    soundState.textContent = game.sound ? 'On' : 'Off';
    colorBtn.setAttribute('aria-pressed', String(game.color));
    colorState.textContent = game.color ? 'On' : 'Off';
    humanFirstBtn.setAttribute('aria-pressed', String(game.humanFirst));
    humanFirstState.textContent = game.humanFirst ? 'On' : 'Off';

    if (levelSelect.value !== String(game.level)) {
      levelSelect.value = String(game.level);
    }
  };

  const setLoading = (fraction: number, label: string) => {
    loadFill.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
    loadLabel.textContent = label;
  };

  const finishLoading = () => {
    loading.hidden = true;
    document.documentElement.classList.remove('booting');
  };

  const loadingError = (messageText: string) => {
    loadError.hidden = false;
    loadError.textContent = messageText;
    loadLabel.textContent = 'Could not start';
  };

  return {
    canvas,
    update,
    setLoading,
    finishLoading,
    loadingError,
    showAbout,
    hideAbout,
    confirmAbort,
    isModalOpen,
  };
}

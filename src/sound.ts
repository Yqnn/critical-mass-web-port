import type { Assets } from './assets.ts';
import { resolveAsset } from './assets.ts';

/**
 * Web Audio playback for the original 'snd ' resources. The WAVs are decoded
 * at 16-bit PCM by tools/extract_assets.py; the original sample rates (7415 -
 * 11130 Hz) are kept and resampled by the browser.
 */
export class SoundPlayer {
  private context: AudioContext | null = null;
  private gain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loading: Promise<void> | null = null;
  private unlocked = false;
  private enabled = true;
  private volume = 0.55;
  private readonly assets: Assets;
  private history: Array<{ id: string; at: number }> = [];

  constructor(assets: Assets) {
    this.assets = assets;
  }

  async load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const entries = Object.entries(this.assets.manifest.snd);
      if (entries.length === 0) return;
      const Ctx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctx) return;
      this.context = new Ctx();
      this.gain = this.context.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.context.destination);

      await Promise.all(
        entries.map(async ([id, path]) => {
          try {
            const response = await fetch(resolveAsset(path));
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.arrayBuffer();
            const buffer = await this.context!.decodeAudioData(data);
            this.buffers.set(id, buffer);
          } catch (error) {
            console.warn(`Could not decode sound ${id}`, error);
          }
        })
      );
    })();
    return this.loading;
  }

  unlock(): void {
    if (this.unlocked) {
      if (this.context?.state === 'suspended') void this.context.resume();
      return;
    }
    this.unlocked = true;
    if (this.context?.state === 'suspended') void this.context.resume();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Debug/test aid: the sound IDs that were actually started. */
  getHistory(): Array<{ id: string; at: number }> {
    return this.history.slice();
  }

  play(id: number | string, volume = 1): void {
    if (!this.enabled || !this.context || !this.gain) return;
    if (this.context.state === 'suspended') void this.context.resume();
    const buffer = this.buffers.get(String(id));
    if (!buffer) return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    const gain = this.context.createGain();
    gain.gain.value = Math.max(0, Math.min(1, volume));
    source.connect(gain);
    gain.connect(this.gain);
    source.start();
    this.history.push({ id: String(id), at: performance.now() });
    if (this.history.length > 64) this.history.shift();
  }
}

/**
 * Explosion sounds rotate 500, 501, ... just like the original's index at
 * A5-0x0554 / A5-0x0556. The index is global (not reset by New Game).
 */
export class ExplosionRotation {
  private index = 0;
  private readonly ids: number[];

  constructor(ids: number[]) {
    this.ids = ids;
  }

  next(): number | null {
    if (this.ids.length === 0) return null;
    const id = this.ids[this.index % this.ids.length];
    this.index = (this.index + 1) % this.ids.length;
    return id;
  }
}

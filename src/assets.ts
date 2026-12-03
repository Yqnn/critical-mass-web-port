export interface PictureInfo {
  image: HTMLImageElement;
  width: number;
  height: number;
  frameLeft: number;
  frameTop: number;
  name: string;
}

export interface Manifest {
  game: {
    title: string;
    version: string;
    author: string;
    publisher: string;
    year: number;
  };
  window: { contentWidth: number; contentHeight: number; titleHeight: number };
  board: {
    rows: number;
    cols: number;
    cellWidth: number;
    cellHeight: number;
    originX: number;
    originY: number;
  };
  thresholds: { corner: number; edge: number; interior: number };
  values: { corner: number; edge: number; interior: number };
  ai: {
    win: number;
    loss: number;
    levels: Array<{ index: number; name: string }>;
  };
  pict: Record<
    string,
    {
      file: string;
      name: string;
      width: number;
      height: number;
      frameLeft: number;
      frameTop: number;
    }
  >;
  cursor: { file: string; hotspotX: number; hotspotY: number };
  snd: Record<string, string>;
  sounds: {
    move: number;
    undo: number;
    win: number;
    alert: number;
    explosions: number[];
  };
  menus: {
    file: Array<{ title: string; key: string }>;
    edit: Array<{ title: string; key: string }>;
    options: Array<{ title: string; key: string; checked?: boolean }>;
    level: string[];
  };
  dialogs: {
    about: { title: string; text: string[] };
    abort: { text: string; cancel: string; ok: string };
  };
}

export interface Assets {
  manifest: Manifest;
  pictures: Record<string, PictureInfo>;
  cursor: PictureInfo & { hotspotX: number; hotspotY: number };
  icon: HTMLImageElement;
  manifestUrl: URL;
}

export function resolveAsset(path: string): string {
  return new URL(path, document.baseURI).href;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

export async function loadManifest(): Promise<{
  manifest: Manifest;
  manifestUrl: URL;
}> {
  const manifestUrl = new URL('assets/manifest.json', document.baseURI);
  const response = await fetch(manifestUrl);
  if (!response.ok) {
    throw new Error(`Could not load ${manifestUrl}: ${response.status}`);
  }
  const manifest = (await response.json()) as Manifest;
  return { manifest, manifestUrl };
}

export async function loadAssets(
  manifest: Manifest,
  manifestUrl: URL,
  onProgress?: (fraction: number, label: string) => void
): Promise<Assets> {
  const pictureIds = Object.keys(manifest.pict);
  const total = pictureIds.length + 2;
  let done = 0;

  onProgress?.(0.1, 'Loading pictures');
  const pictureEntries = await Promise.all(
    pictureIds.map(async (id) => {
      const info = manifest.pict[id];
      const image = await loadImage(resolveAsset(info.file));
      done++;
      onProgress?.(0.1 + (done / total) * 0.75, info.name);
      return [
        id,
        {
          image,
          width: info.width,
          height: info.height,
          frameLeft: info.frameLeft,
          frameTop: info.frameTop,
          name: info.name,
        } satisfies PictureInfo,
      ] as const;
    })
  );

  onProgress?.(0.9, 'Loading cursor');
  const cursorImage = await loadImage(resolveAsset(manifest.cursor.file));
  done++;
  onProgress?.(0.95, 'Loading icon');
  const icon = await loadImage(resolveAsset('assets/icons/icon-128.png'));
  done++;
  onProgress?.(1, 'Ready');

  return {
    manifest,
    pictures: Object.fromEntries(pictureEntries),
    cursor: {
      image: cursorImage,
      width: 16,
      height: 16,
      frameLeft: 0,
      frameTop: 0,
      name: 'bomb-cursor',
      hotspotX: manifest.cursor.hotspotX,
      hotspotY: manifest.cursor.hotspotY,
    },
    icon,
    manifestUrl,
  };
}

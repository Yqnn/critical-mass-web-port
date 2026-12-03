const SETTINGS_KEY = 'criticalMassSettingsV1';
const SAVE_KEY = 'criticalMassSaveV1';

export interface Settings {
  sound: boolean;
  color: boolean;
  humanFirst: boolean;
  level: number;
}

const defaults: Settings = {
  sound: true,
  color: false,
  humanFirst: true,
  level: 1,
};

export function loadSettings(): {
  settings: Settings;
  setSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
} {
  let parsed: Partial<Settings> = {};
  try {
    parsed = JSON.parse(
      localStorage.getItem(SETTINGS_KEY) ?? '{}'
    ) as Partial<Settings>;
  } catch {
    parsed = {};
  }
  const settings: Settings = {
    ...defaults,
    ...parsed,
    level:
      typeof parsed.level === 'number' && parsed.level >= 0 && parsed.level <= 2
        ? Math.trunc(parsed.level)
        : defaults.level,
  };
  const setSetting = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    settings[key] = value;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Storage may be disabled; settings are still live for this session.
    }
  };
  return { settings, setSetting };
}

export function loadSave(): string | null {
  try {
    return localStorage.getItem(SAVE_KEY);
  } catch {
    return null;
  }
}

export function writeSave(value: string): void {
  try {
    localStorage.setItem(SAVE_KEY, value);
  } catch {
    // Ignore quota/private-mode failures.
  }
}

export function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // Ignore.
  }
}

// Device/performance settings shared by engine and UI (persisted in localStorage).

export interface DeviceSettings {
  haptics: 'off' | 'light' | 'strong';
  maxPolyphony: number;
  reducedVisuals: boolean;
  velocityMode: 'position' | 'fixed' | 'pressure';
  velocitySens: number; // 0..1
  fixedVelocity: number;
  lookahead: number; // seconds
}

const KEY = 'pocketstudio.settings.v1';

export const settings: DeviceSettings = {
  haptics: 'light',
  maxPolyphony: 16,
  reducedVisuals: false,
  velocityMode: 'position',
  velocitySens: 0.7,
  fixedVelocity: 0.8,
  lookahead: 0.12,
  ...(() => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<DeviceSettings>;
    } catch {
      return {};
    }
  })(),
};

const listeners = new Set<() => void>();

export function updateSettings(p: Partial<DeviceSettings>) {
  Object.assign(settings, p);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable */
  }
  listeners.forEach((l) => l());
}

export function onSettings(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

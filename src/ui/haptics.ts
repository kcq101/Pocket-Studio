// Configurable haptic feedback. Uses the Vibration API where available
// (Android Chrome); silently does nothing elsewhere.

import { settings } from '../engine/settings';

export type HapticKind = 'key' | 'pad' | 'step' | 'button' | 'detent' | 'record' | 'confirm' | 'error';

const PATTERNS: Record<HapticKind, [number | number[], number | number[]]> = {
  // [light, strong]
  key: [6, 12],
  pad: [9, 18],
  step: [5, 10],
  button: [7, 12],
  detent: [3, 6],
  record: [[18, 40, 18], [30, 50, 30]],
  confirm: [[8, 30, 8], [14, 40, 14]],
  error: [[25, 30, 25, 30, 25], [40, 40, 40, 40, 40]],
};

const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
let lastDetent = 0;

export function haptic(kind: HapticKind) {
  if (!canVibrate || settings.haptics === 'off') return;
  if (kind === 'detent') {
    // rate-limit knob detents so dragging doesn't buzz continuously
    const now = performance.now();
    if (now - lastDetent < 45) return;
    lastDetent = now;
  }
  const p = PATTERNS[kind][settings.haptics === 'strong' ? 1 : 0];
  try {
    navigator.vibrate(p);
  } catch {
    /* ignore */
  }
}

export const hapticsSupported = canVibrate;

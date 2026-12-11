// Non-destructive preset editing. Editing a factory or user preset creates a
// project-local working copy assigned to the track; the original is untouched.

import type { Draft } from 'immer';
import type { InstrumentPreset } from './types';
import { mutate, S, useStudio, toast } from './store';
import { resolvePreset } from '../engine/engine';
import { FACTORY_BY_ID } from '../engine/presets';
import { uid } from './defaults';
import { saveUserPreset, deleteUserPreset } from './db';

export function currentPreset(trackId: string): InstrumentPreset | null {
  const st = S();
  const t = st.project.tracks.find((x) => x.id === trackId);
  if (!t || t.kind !== 'instrument') return null;
  return resolvePreset(t.instrumentId, st.project, st.userPresets);
}

export function editTrackPreset(trackId: string, fn: (p: Draft<InstrumentPreset>) => void, coalesce?: string) {
  const st = S();
  const t = st.project.tracks.find((x) => x.id === trackId);
  if (!t || t.kind !== 'instrument') return;
  const isLocal = !!st.project.localPresets[t.instrumentId];
  mutate((d) => {
    const dt = d.tracks.find((x) => x.id === trackId)!;
    let id = dt.instrumentId;
    if (!isLocal) {
      const src = resolvePreset(id, st.project, st.userPresets);
      const copy: InstrumentPreset = JSON.parse(JSON.stringify(src));
      copy.id = uid('loc_');
      copy.basedOn = src.basedOn ?? src.id;
      copy.custom = true;
      d.localPresets[copy.id] = copy;
      dt.instrumentId = copy.id;
      id = copy.id;
    }
    fn(d.localPresets[id]);
  }, { coalesce: coalesce ?? 'preset:' + trackId });
}

export function isEdited(trackId: string) {
  const st = S();
  const t = st.project.tracks.find((x) => x.id === trackId);
  return !!(t && st.project.localPresets[t.instrumentId]);
}

/** Revert a track's working copy back to the preset it was based on. */
export function revertTrackPreset(trackId: string) {
  const st = S();
  const t = st.project.tracks.find((x) => x.id === trackId);
  if (!t) return;
  const local = st.project.localPresets[t.instrumentId];
  if (!local) return;
  const base = local.basedOn && (FACTORY_BY_ID[local.basedOn] || st.userPresets.find((u) => u.id === local.basedOn)) ? local.basedOn : 'grand';
  mutate((d) => {
    const dt = d.tracks.find((x) => x.id === trackId)!;
    delete d.localPresets[dt.instrumentId];
    dt.instrumentId = base;
  });
}

export function assignPreset(trackId: string, presetId: string) {
  mutate((d) => {
    const dt = d.tracks.find((x) => x.id === trackId);
    if (!dt) return;
    // drop the old local copy if no other track uses it
    const old = dt.instrumentId;
    dt.instrumentId = presetId;
    if (d.localPresets[old] && !d.tracks.some((x) => x.instrumentId === old)) delete d.localPresets[old];
  });
}

export async function saveAsUserPreset(trackId: string, name: string, category: string) {
  const p = currentPreset(trackId);
  if (!p) return;
  const copy: InstrumentPreset = JSON.parse(JSON.stringify(p));
  copy.id = uid('usr_');
  copy.name = name;
  copy.category = category;
  copy.custom = true;
  copy.basedOn = p.basedOn ?? p.id;
  await saveUserPreset(copy);
  useStudio.setState((s) => ({ userPresets: [...s.userPresets, copy] }));
  assignPreset(trackId, copy.id);
  toast(`Saved preset “${name}”`);
}

export async function removeUserPreset(id: string) {
  await deleteUserPreset(id);
  useStudio.setState((s) => ({ userPresets: s.userPresets.filter((u) => u.id !== id) }));
}

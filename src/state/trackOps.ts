// Track-level operations shared by the Arranger, Mixer and Drums workspaces.

import type { Track, TrackKind } from './types';
import { mutate, S, setUi, toast } from './store';
import { newTrack, uid, BAR } from './defaults';

export const MAX_TRACKS = 16;

export function addTrack(kind: TrackKind, opts: Partial<Track> = {}): string | null {
  const p = S().project;
  if (p.tracks.length >= MAX_TRACKS) {
    toast(`Track limit reached (${MAX_TRACKS})`);
    return null;
  }
  const t = newTrack(kind, p.tracks.length, opts);
  if (kind === 'drum') {
    t.name = p.tracks.some((x) => x.kind === 'drum') ? `Drums ${p.tracks.filter((x) => x.kind === 'drum').length + 1}` : 'Drums';
    const start = p.loop.on ? p.loop.start : 0;
    const len = p.loop.on ? p.loop.end - p.loop.start : BAR * 2;
    t.clips.push({ id: uid('clp_'), type: 'drum', start, length: len, chain: [p.patterns[0].id] });
  }
  if (kind === 'instrument' && !opts.instrumentId) {
    const pool = ['pad', 'ebass', 'strings', 'bell', 'organ', 'alead', 'wurli', 'brass'];
    t.instrumentId = pool[p.tracks.length % pool.length];
  }
  mutate((d) => {
    d.tracks.push(t);
  });
  setUi(kind === 'drum' ? { drumTrackId: t.id, selectedTrackId: t.id } : { selectedTrackId: t.id });
  return t.id;
}

export function deleteTrack(id: string) {
  mutate((d) => {
    d.tracks = d.tracks.filter((t) => t.id !== id);
  });
  const p = S().project;
  const ui = S().ui;
  if (ui.selectedTrackId === id) setUi({ selectedTrackId: p.tracks.find((t) => t.kind === 'instrument')?.id ?? p.tracks[0]?.id ?? '' });
  if (ui.drumTrackId === id) setUi({ drumTrackId: p.tracks.find((t) => t.kind === 'drum')?.id ?? '' });
}

export function duplicateTrack(id: string) {
  const p = S().project;
  const src = p.tracks.find((t) => t.id === id);
  if (!src) return;
  if (p.tracks.length >= MAX_TRACKS) return toast(`Track limit reached (${MAX_TRACKS})`);
  const copy: Track = JSON.parse(JSON.stringify(src));
  copy.id = uid('trk_');
  copy.name = src.name + ' 2';
  copy.solo = false;
  copy.clips = copy.clips.map((c) => ({ ...c, id: uid('clp_') }));
  mutate((d) => {
    const i = d.tracks.findIndex((t) => t.id === id);
    d.tracks.splice(i + 1, 0, copy);
  });
  setUi({ selectedTrackId: copy.id });
}

export function updateTrack(id: string, fn: (t: Track) => void, coalesce?: string) {
  mutate((d) => {
    const t = d.tracks.find((x) => x.id === id);
    if (t) fn(t as Track);
  }, coalesce ? { coalesce } : undefined);
}

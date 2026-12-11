// IndexedDB persistence (via idb-keyval): projects, recorded audio, presets.

import { createStore, get, set, del, keys, getMany } from 'idb-keyval';
import type { InstrumentPreset, Project } from './types';

const projects = createStore('pocketstudio-projects', 'projects');
const audio = createStore('pocketstudio-audio', 'audio');
const presets = createStore('pocketstudio-presets', 'presets');
const meta = createStore('pocketstudio-meta', 'meta');

export interface ProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
  createdAt: number;
  bpm: number;
  tracks: number;
}

export async function saveProject(p: Project) {
  await set(p.id, p, projects);
  const m: ProjectMeta = { id: p.id, name: p.name, updatedAt: p.updatedAt, createdAt: p.createdAt, bpm: p.bpm, tracks: p.tracks.length };
  const index = ((await get<Record<string, ProjectMeta>>('index', meta)) ?? {}) as Record<string, ProjectMeta>;
  index[p.id] = m;
  await set('index', index, meta);
}

export async function loadProject(id: string) {
  return get<Project>(id, projects);
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const index = (await get<Record<string, ProjectMeta>>('index', meta)) ?? {};
  return Object.values(index).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string) {
  const p = await loadProject(id);
  await del(id, projects);
  const index = (await get<Record<string, ProjectMeta>>('index', meta)) ?? {};
  delete index[id];
  await set('index', index, meta);
  // Garbage-collect audio that no other project references.
  if (p) {
    const ids = new Set(audioIdsOf(p));
    if (ids.size) {
      const others = await getMany<Project>(await otherProjectIds(id), projects);
      for (const o of others) if (o) audioIdsOf(o).forEach((a) => ids.delete(a));
      for (const a of ids) await del(a, audio);
    }
  }
}

async function otherProjectIds(exclude: string) {
  return ((await keys(projects)) as string[]).filter((k) => k !== exclude);
}

export function audioIdsOf(p: Project): string[] {
  const out: string[] = [];
  for (const t of p.tracks) for (const c of t.clips) if (c.type === 'audio') out.push(c.audioId);
  return out;
}

export async function getLastProjectId() {
  return get<string>('last', meta);
}
export async function setLastProjectId(id: string) {
  return set('last', id, meta);
}

export interface StoredAudio {
  sampleRate: number;
  channels: Float32Array[];
}

export async function saveAudio(id: string, a: StoredAudio) {
  await set(id, a, audio);
}
export async function loadAudio(id: string) {
  return get<StoredAudio>(id, audio);
}

export async function saveUserPreset(p: InstrumentPreset) {
  await set(p.id, p, presets);
}
export async function deleteUserPreset(id: string) {
  await del(id, presets);
}
export async function listUserPresets(): Promise<InstrumentPreset[]> {
  const ks = (await keys(presets)) as string[];
  const all = await getMany<InstrumentPreset>(ks, presets);
  return all.filter((x): x is InstrumentPreset => !!x);
}

export async function saveDrumPatternLibrary(lib: unknown) {
  await set('patternLibrary', lib, meta);
}
export async function loadDrumPatternLibrary<T>() {
  return get<T>('patternLibrary', meta);
}

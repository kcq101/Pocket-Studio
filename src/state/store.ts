import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type { InstrumentPreset, Project, Workspace } from './types';
import { newProject } from './defaults';
import { saveProject, setLastProjectId } from './db';

export interface KeyboardPrefs {
  visibleOctaves: number; // 1..4 (fractional allowed via key width)
  keyWidth: number; // px of a white key (0 = auto fit)
  keyHeight: number; // 0.5..1 of available area
  baseOctave: number; // MIDI octave of leftmost C (e.g. 3 = C3 = 48)
  scroll: number; // horizontal scroll in white keys
  blackRatio: number; // black key height ratio 0.5..0.75
  blackWidth: number; // black key width ratio 0.5..0.75
  labels: 'none' | 'c' | 'all';
  layout: 'single' | 'dual';
  scaleHighlight: boolean;
  scaleLock: boolean;
  chord: 'off' | 'maj' | 'min' | '7' | 'maj7' | 'min7' | 'sus4' | 'power' | 'diatonic';
  arp: { on: boolean; mode: 'up' | 'down' | 'updown' | 'random' | 'order'; rate: '1/8' | '1/16' | '1/8t' | '1/32'; octaves: number; gate: number; latch: boolean };
  velocityCurve: number;
}

const KB_KEY = 'pocketstudio.keyboard.v1';
const defaultKb: KeyboardPrefs = {
  visibleOctaves: 2,
  keyWidth: 0,
  keyHeight: 1,
  baseOctave: 4,
  scroll: 7,
  blackRatio: 0.6,
  blackWidth: 0.62,
  labels: 'c',
  layout: 'single',
  scaleHighlight: false,
  scaleLock: false,
  chord: 'off',
  arp: { on: false, mode: 'up', rate: '1/16', octaves: 1, gate: 0.6, latch: false },
  velocityCurve: 1,
};
function loadKb(): KeyboardPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KB_KEY) || '{}');
    return { ...defaultKb, ...raw, arp: { ...defaultKb.arp, ...(raw.arp || {}) } };
  } catch {
    return defaultKb;
  }
}

export interface UiState {
  workspace: Workspace;
  selectedTrackId: string;
  drumTrackId: string;
  editPatternId: string;
  selectedPad: number;
  labTab: 'osc' | 'filter' | 'env' | 'mod' | 'fx';
  pianoRollClip: { trackId: string; clipId: string } | null;
  arrZoom: number; // px per beat
  arrScroll: number; // ticks
  showProjects: boolean;
  showSettings: boolean;
  toast: string | null;
}

export interface TransportUi {
  playing: boolean;
  recording: boolean;
  countingIn: boolean;
  metronome: boolean;
  countIn: boolean;
  overdub: boolean;
  recSource: 'midi' | 'audio';
  quantizeRec: 0 | 6 | 12 | 24 | 48; // ticks (0 = off)
}

interface StudioState {
  project: Project;
  ui: UiState;
  transport: TransportUi;
  kb: KeyboardPrefs;
  past: Project[];
  future: Project[];
  userPresets: InstrumentPreset[];
  saveState: 'saved' | 'dirty' | 'saving' | 'error';
}

interface MutateOpts {
  history?: boolean;
  /** Coalesce rapid edits (e.g. knob drags) into one undo step. */
  coalesce?: string;
}

const MAX_HISTORY = 80;
let lastCoalesce: { key: string; at: number } | null = null;

function initialUi(p: Project): UiState {
  const firstInst = p.tracks.find((t) => t.kind === 'instrument');
  const drum = p.tracks.find((t) => t.kind === 'drum');
  return {
    workspace: 'keys',
    selectedTrackId: firstInst?.id ?? p.tracks[0]?.id ?? '',
    drumTrackId: drum?.id ?? '',
    editPatternId: p.patterns[0]?.id ?? '',
    selectedPad: 0,
    labTab: 'osc',
    pianoRollClip: null,
    arrZoom: 22,
    arrScroll: 0,
    showProjects: false,
    showSettings: false,
    toast: null,
  };
}

const first = newProject();

export const useStudio = create<StudioState>()(() => ({
  project: first,
  ui: initialUi(first),
  transport: {
    playing: false, recording: false, countingIn: false, metronome: false, countIn: true, overdub: true, recSource: 'midi', quantizeRec: 0,
  },
  kb: loadKb(),
  past: [],
  future: [],
  userPresets: [],
  saveState: 'saved',
}));

export const S = () => useStudio.getState();

export function mutate(fn: (d: Draft<Project>) => void, opts: MutateOpts = { history: true }) {
  const st = useStudio.getState();
  const next = produce(st.project, (d) => {
    fn(d);
    d.updatedAt = Date.now();
  });
  if (next === st.project) return;
  let past = st.past;
  if (opts.history !== false) {
    const now = performance.now();
    const coalesced = opts.coalesce && lastCoalesce && lastCoalesce.key === opts.coalesce && now - lastCoalesce.at < 1200;
    if (!coalesced) past = [...st.past.slice(-MAX_HISTORY + 1), st.project];
    lastCoalesce = opts.coalesce ? { key: opts.coalesce, at: now } : null;
  }
  useStudio.setState({ project: next, past, future: opts.history !== false ? [] : st.future, saveState: 'dirty' });
}

export function undo() {
  const st = useStudio.getState();
  if (!st.past.length) return false;
  const prev = st.past[st.past.length - 1];
  lastCoalesce = null;
  useStudio.setState({ project: prev, past: st.past.slice(0, -1), future: [st.project, ...st.future].slice(0, MAX_HISTORY), saveState: 'dirty' });
  fixUiRefs();
  return true;
}

export function redo() {
  const st = useStudio.getState();
  if (!st.future.length) return false;
  const nxt = st.future[0];
  lastCoalesce = null;
  useStudio.setState({ project: nxt, past: [...st.past, st.project], future: st.future.slice(1), saveState: 'dirty' });
  fixUiRefs();
  return true;
}

/** Keep UI selections valid after undo/redo/project load. */
export function fixUiRefs() {
  const { project: p, ui } = useStudio.getState();
  const patch: Partial<UiState> = {};
  if (!p.tracks.find((t) => t.id === ui.selectedTrackId)) {
    patch.selectedTrackId = p.tracks.find((t) => t.kind === 'instrument')?.id ?? p.tracks[0]?.id ?? '';
  }
  if (!p.tracks.find((t) => t.id === ui.drumTrackId && t.kind === 'drum')) {
    patch.drumTrackId = p.tracks.find((t) => t.kind === 'drum')?.id ?? '';
  }
  if (!p.patterns.find((x) => x.id === ui.editPatternId)) patch.editPatternId = p.patterns[0]?.id ?? '';
  if (ui.pianoRollClip) {
    const t = p.tracks.find((x) => x.id === ui.pianoRollClip!.trackId);
    if (!t || !t.clips.find((c) => c.id === ui.pianoRollClip!.clipId)) patch.pianoRollClip = null;
  }
  if (Object.keys(patch).length) setUi(patch);
}

export function setUi(p: Partial<UiState>) {
  useStudio.setState((s) => ({ ui: { ...s.ui, ...p } }));
}

export function setTransport(p: Partial<TransportUi>) {
  useStudio.setState((s) => ({ transport: { ...s.transport, ...p } }));
}

export function setKb(p: Partial<KeyboardPrefs>) {
  useStudio.setState((s) => {
    const kb = { ...s.kb, ...p };
    try {
      localStorage.setItem(KB_KEY, JSON.stringify(kb));
    } catch {
      /* */
    }
    return { kb };
  });
}

export function loadIntoStore(p: Project) {
  useStudio.setState({ project: p, ui: { ...initialUi(p), workspace: useStudio.getState().ui.workspace }, past: [], future: [], saveState: 'saved' });
  void setLastProjectId(p.id);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  setUi({ toast: msg });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setUi({ toast: null }), 2200);
}

// ------------------------------------------------------------------ autosave
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> | null = null;

export async function saveNow() {
  clearTimeout(saveTimer);
  const p = useStudio.getState().project;
  useStudio.setState({ saveState: 'saving' });
  try {
    saving = saveProject(p);
    await saving;
    await setLastProjectId(p.id);
    if (useStudio.getState().project === p) useStudio.setState({ saveState: 'saved' });
    else useStudio.setState({ saveState: 'dirty' });
  } catch (e) {
    console.error('save failed', e);
    useStudio.setState({ saveState: 'error' });
  } finally {
    saving = null;
  }
}

export function startAutosave() {
  useStudio.subscribe((s, prev) => {
    if (s.project !== prev.project) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => void saveNow(), 1200);
    }
  });
  const flush = () => {
    if (useStudio.getState().saveState === 'dirty') void saveNow();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);
}

// ----------------------------------------------------------- selectors
export const selProject = (s: StudioState) => s.project;
export const getTrack = (id: string) => useStudio.getState().project.tracks.find((t) => t.id === id);

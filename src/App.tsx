import { useEffect, useState } from 'react';
import { useStudio, startAutosave } from './state/store';
import { TopPanel } from './ui/TopPanel';
import { KeysWorkspace } from './ui/workspaces/Keys';
import { DrumsWorkspace } from './ui/workspaces/Drums';
import { MixerWorkspace } from './ui/workspaces/Mixer';
import { ArrangerWorkspace } from './ui/workspaces/Arranger';
import { LabWorkspace } from './ui/workspaces/Lab';
import { bootProject, unlockAudio } from './studio';
import { Logo, Icon } from './ui/icons';
import { onCtxState, hasCtx } from './engine/context';
import { onSampleProgress } from './engine/sampleLibrary';
import { ProjectsSheet } from './ui/ProjectsSheet';
import { settings, onSettings } from './engine/settings';
import { haptic } from './ui/haptics';
import { undo, redo } from './state/store';
import { togglePlay, toggleRecord } from './studio';

function Unlock({ onUnlocked }: { onUnlocked: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="unlock">
      <div className="box">
        <Logo />
        <button className="power" aria-label="Power on" disabled={busy} onClick={async () => {
          setBusy(true);
          haptic('confirm');
          const ok = await unlockAudio();
          setBusy(false);
          if (ok) onUnlocked();
        }}><Icon.power /></button>
        <p>{busy ? 'Warming up…' : 'Tap POWER to switch on the studio. Turn your phone sideways and turn the volume up.'}</p>
      </div>
    </div>
  );
}

function LoadingBadge() {
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => onSampleProgress((_id, done, total) => setProg(done >= total ? null : { done, total })), []);
  if (!prog) return null;
  return (
    <div className="toast" style={{ bottom: 'auto', top: 60 }}>
      Loading piano samples {prog.done}/{prog.total}
      <div className="loadbar" style={{ marginTop: 5 }}><i style={{ width: `${(prog.done / prog.total) * 100}%` }} /></div>
    </div>
  );
}

export default function App() {
  const ws = useStudio((s) => s.ui.workspace);
  const toastMsg = useStudio((s) => s.ui.toast);
  const showProjects = useStudio((s) => s.ui.showProjects);
  const [booted, setBooted] = useState(false);
  const [audioOn, setAudioOn] = useState(false);
  const [rotateDismissed, setRotateDismissed] = useState(false);
  const [reduced, setReduced] = useState(settings.reducedVisuals);

  useEffect(() => {
    void bootProject().then(() => {
      setBooted(true);
      startAutosave();
    });
    return onSettings(() => setReduced(settings.reducedVisuals));
  }, []);

  // Watch for Android suspending the context (e.g. after a phone call)
  useEffect(() => onCtxState((s) => {
    if (hasCtx() && s !== 'running' && document.visibilityState === 'visible') setAudioOn(false);
  }), []);

  // Desktop keyboard shortcuts (optional; the app is fully touch-operable)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (e.key === 'r' && !e.ctrlKey && !e.metaKey) toggleRecord();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  if (!booted) return <div className="device"><div /><div className="body" /><div /></div>;

  return (
    <div className={'device' + (reduced ? ' reduced' : '')}>
      <div className="cheek" />
      <div className="body">
        <TopPanel />
        <div className="workspace">
          {ws === 'keys' && <KeysWorkspace />}
          {ws === 'drums' && <DrumsWorkspace />}
          {ws === 'mixer' && <MixerWorkspace />}
          {ws === 'arranger' && <ArrangerWorkspace />}
          {ws === 'lab' && <LabWorkspace />}
        </div>
      </div>
      <div className="cheek right" />
      {!audioOn && <Unlock onUnlocked={() => setAudioOn(true)} />}
      {showProjects && <ProjectsSheet />}
      {toastMsg && <div className="toast">{toastMsg}</div>}
      <LoadingBadge />
      <div className={'rotate-hint' + (rotateDismissed ? ' dismissed' : '')}>
        <Logo />
        <p>Pocket Studio is designed for landscape. Rotate your phone sideways for the full workstation.</p>
        <button className="hwbtn" onClick={() => setRotateDismissed(true)}>Continue anyway</button>
      </div>
    </div>
  );
}

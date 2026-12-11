import { useState } from 'react';
import { useStudio } from '../state/store';
import { CATEGORIES, FACTORY_PRESETS } from '../engine/presets';
import { assignPreset, removeUserPreset } from '../state/presetOps';
import { Sheet, HwButton } from './controls';
import { engine, resolvePreset } from '../engine/engine';
import { isAudioReady } from '../studio';
import { haptic } from './haptics';

export function InstrumentBrowser({ trackId, onClose }: { trackId: string; onClose: () => void }) {
  const project = useStudio((s) => s.project);
  const userPresets = useStudio((s) => s.userPresets);
  const track = project.tracks.find((t) => t.id === trackId);
  const current = track ? resolvePreset(track.instrumentId, project, userPresets) : null;
  const [cat, setCat] = useState<string>(current?.custom && !current.basedOn ? 'User' : (current?.category ?? 'Piano'));
  const cats = [...CATEGORIES, 'User'];
  const list = cat === 'User' ? userPresets : FACTORY_PRESETS.filter((p) => p.category === cat);

  const pick = (id: string) => {
    haptic('confirm');
    assignPreset(trackId, id);
    // audition after the engine picks up the new preset
    setTimeout(() => {
      if (!isAudioReady()) return;
      const inst = engine.instrumentFor(trackId);
      if (!inst) return;
      const t = engine.ctx.currentTime + 0.02;
      [60, 64, 67].forEach((n, i) => { inst.noteOn(n, 0.72, t + i * 0.04, 'audition'); inst.noteOff(n, t + 0.7, 'audition'); });
    }, 30);
  };

  return (
    <Sheet title="Instrument Library" onClose={onClose} wide>
      <div className="browser">
        <div className="cats">
          {cats.map((c) => (
            <button key={c} className={'cat' + (cat === c ? ' on' : '')} onClick={() => { haptic('button'); setCat(c); }}>
              <span className="led" />{c}
            </button>
          ))}
        </div>
        <div className="plist">
          {list.length === 0 && <p className="hint">No saved presets yet. Shape a sound in the Sound Lab and tap “Save As”.</p>}
          {list.map((p) => {
            const active = current && (current.id === p.id || current.basedOn === p.id);
            return (
              <div key={p.id} className={'pitem' + (active ? ' on' : '')} onClick={() => pick(p.id)}>
                <span className="pname">{p.name}</span>
                <span className="ptype">{p.engine === 'sample' ? 'SAMPLED' : p.synth.fm.on ? 'FM' : 'ANALOG'}</span>
                {cat === 'User' && (
                  <span onClick={(e) => e.stopPropagation()}>
                    <HwButton size="xs" onClick={() => void removeUserPreset(p.id)} title="Delete preset">✕</HwButton>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}

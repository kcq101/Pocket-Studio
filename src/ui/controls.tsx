import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { haptic } from './haptics';

// ------------------------------------------------------------------- Knob
interface KnobProps {
  value: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
  onStart?: () => void;
  label?: string;
  size?: number;
  format?: (v: number) => string;
  bipolar?: boolean;
  steps?: number; // detents (0 = continuous)
  defaultValue?: number;
  log?: boolean;
  color?: string;
}

const ARC = 270;

function toNorm(v: number, min: number, max: number, log?: boolean) {
  if (log) return Math.log(v / min) / Math.log(max / min);
  return (v - min) / (max - min);
}
function fromNorm(n: number, min: number, max: number, log?: boolean) {
  n = Math.min(1, Math.max(0, n));
  if (log) return min * Math.pow(max / min, n);
  return min + n * (max - min);
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number) {
  const p = (a: number) => {
    const rad = ((a - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  };
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M ${x0} ${y0} A ${r} ${r} 0 ${large} ${sweep} ${x1} ${y1}`;
}

export function Knob({
  value, min = 0, max = 1, onChange, onStart, label, size = 44, format, bipolar, steps = 0, defaultValue, log, color = 'var(--amber)',
}: KnobProps) {
  const [active, setActive] = useState(false);
  const drag = useRef<{ y: number; x: number; n: number; id: number; lastStep: number } | null>(null);
  const lastTap = useRef(0);
  const n = toNorm(value, min, max, log);
  const angle = -ARC / 2 + n * ARC;
  const r = size / 2;
  const startA = bipolar ? 0 : -ARC / 2;

  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const now = performance.now();
    if (now - lastTap.current < 300 && defaultValue !== undefined) {
      onStart?.();
      onChange(defaultValue);
      haptic('button');
      lastTap.current = 0;
      return;
    }
    lastTap.current = now;
    drag.current = { y: e.clientY, x: e.clientX, n, id: e.pointerId, lastStep: Math.round(n * (steps || 20)) };
    setActive(true);
    onStart?.();
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = d.y - e.clientY + (e.clientX - d.x) * 0.5;
    const sens = 160;
    let nn = Math.min(1, Math.max(0, d.n + dy / sens));
    if (steps) nn = Math.round(nn * steps) / steps;
    const st = Math.round(nn * (steps || 20));
    if (st !== d.lastStep) {
      d.lastStep = st;
      haptic('detent');
    }
    const v = fromNorm(nn, min, max, log);
    if (v !== value) onChange(v);
  };
  const onUp = (e: React.PointerEvent) => {
    if (drag.current?.id === e.pointerId) {
      drag.current = null;
      setActive(false);
    }
  };

  const ticks = [];
  const tickCount = steps && steps <= 12 ? steps + 1 : 11;
  for (let i = 0; i < tickCount; i++) {
    const a = ((-ARC / 2 + (i / (tickCount - 1)) * ARC - 90) * Math.PI) / 180;
    ticks.push(
      <line key={i} x1={r + Math.cos(a) * (r - 1)} y1={r + Math.sin(a) * (r - 1)} x2={r + Math.cos(a) * (r - 4)} y2={r + Math.sin(a) * (r - 4)}
        stroke="rgba(233,226,208,.35)" strokeWidth={1} />,
    );
  }
  const kr = r - 7;
  return (
    <div className={'knob' + (active ? ' active' : '')} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <span className="val">{format ? format(value) : value.toFixed(2)}</span>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <defs>
          <radialGradient id="kcap" cx="45%" cy="35%" r="70%">
            <stop offset="0" stopColor="#d9d6cf" />
            <stop offset=".55" stopColor="#9b978f" />
            <stop offset="1" stopColor="#6d6a64" />
          </radialGradient>
          <linearGradient id="kbody" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3b3733" />
            <stop offset="1" stopColor="#161412" />
          </linearGradient>
        </defs>
        {ticks}
        <path d={arcPath(r, r, r - 2.5, -ARC / 2, ARC / 2)} stroke="#151311" strokeWidth={2.5} fill="none" strokeLinecap="round" />
        {Math.abs(angle - startA) > 0.5 && (
          <path d={arcPath(r, r, r - 2.5, Math.min(startA, angle), Math.max(startA, angle))} stroke={color} strokeWidth={2.5} fill="none" strokeLinecap="round"
            style={{ filter: `drop-shadow(0 0 2px ${color})` }} />
        )}
        <circle cx={r} cy={r + 1.5} r={kr} fill="rgba(0,0,0,.5)" />
        <circle cx={r} cy={r} r={kr} fill="url(#kbody)" stroke="#0e0d0c" strokeWidth={1} />
        {/* knurl */}
        <circle cx={r} cy={r} r={kr - 1} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth={2} strokeDasharray="1.2 1.6" />
        <circle cx={r} cy={r} r={kr * 0.62} fill="url(#kcap)" />
        <g transform={`rotate(${angle} ${r} ${r})`}>
          <line x1={r} y1={r - kr + 2} x2={r} y2={r - kr * 0.25} stroke="#f6efdc" strokeWidth={2.2} strokeLinecap="round" />
        </g>
      </svg>
      {label && <span className="label">{label}</span>}
    </div>
  );
}

// ------------------------------------------------------------------- Fader
interface FaderProps {
  value: number;
  max?: number;
  onChange: (v: number) => void;
  onStart?: () => void;
  height?: number;
  width?: number;
  children?: ReactNode;
  defaultValue?: number;
}
export function Fader({ value, max = 1.2, onChange, onStart, height = 140, width = 36, children, defaultValue = 0.85 }: FaderProps) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; v: number; id: number } | null>(null);
  const lastTap = useRef(0);
  const pos = 1 - value / max;
  return (
    <div
      ref={ref}
      className="fader"
      style={{ height, width }}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.target as Element).setPointerCapture(e.pointerId);
        const now = performance.now();
        onStart?.();
        if (now - lastTap.current < 300) {
          onChange(defaultValue);
          haptic('button');
          return;
        }
        lastTap.current = now;
        drag.current = { y: e.clientY, v: value, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId || !ref.current) return;
        const h = ref.current.clientHeight - 12;
        const nv = Math.min(max, Math.max(0, d.v + ((d.y - e.clientY) / h) * max));
        if (Math.abs(nv - 1) < 0.02 && Math.abs(value - 1) >= 0.02) haptic('detent');
        onChange(Math.abs(nv - 1) < 0.015 ? 1 : nv);
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      <div className="ticks" />
      <div className="slot" />
      {children}
      <div className="cap" style={{ top: `calc(6px + ${pos} * (100% - 12px))` }} />
    </div>
  );
}

// ------------------------------------------------------------------- Buttons
interface BtnProps {
  children?: ReactNode;
  on?: boolean;
  led?: boolean;
  onClick?: () => void;
  className?: string;
  title?: string;
  style?: CSSProperties;
  disabled?: boolean;
  variant?: 'green' | 'red' | 'cream';
  size?: 'sm' | 'xs';
  haptics?: boolean;
}
export function HwButton({ children, on, led, onClick, className = '', title, style, disabled, variant, size, haptics = true }: BtnProps) {
  return (
    <button
      className={['hwbtn', on ? 'on' : '', variant ?? '', size ?? '', className].join(' ')}
      title={title}
      aria-label={title}
      aria-pressed={on}
      style={style}
      disabled={disabled}
      onClick={() => {
        if (haptics) haptic('button');
        onClick?.();
      }}
    >
      {led && <span className="led" />}
      {children}
    </button>
  );
}

export function Seg<T extends string | number>({ options, value, onChange, labels }: { options: readonly T[]; value: T; onChange: (v: T) => void; labels?: Record<string, string> }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={String(o)} className={o === value ? 'on' : ''} onClick={() => { haptic('button'); onChange(o); }}>
          {labels?.[String(o)] ?? String(o)}
        </button>
      ))}
    </div>
  );
}

export function Sheet({ title, onClose, children, actions, wide }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" style={wide ? { maxWidth: '96vw' } : undefined}>
        <header>
          <h2>{title}</h2>
          {actions}
          <HwButton size="sm" onClick={onClose} title="Close">✕</HwButton>
        </header>
        <div className="content">{children}</div>
      </div>
    </div>
  );
}

/** Vertical LED ladder meter driven by a getter, animated via rAF without React re-renders. */
export function LedMeter({ get, height = 120, width = 6, segments = 16 }: { get: () => number; height?: number; width?: number; segments?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0;
    let level = 0;
    let peakHold = 0;
    let peakT = 0;
    const c = ref.current!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = width * dpr;
    c.height = height * dpr;
    const g = c.getContext('2d')!;
    const loop = () => {
      const v = get();
      const db = v > 0 ? 20 * Math.log10(v) : -90;
      const n = Math.max(0, Math.min(1, (db + 48) / 48));
      level = n > level ? n : level * 0.9 + n * 0.1;
      const now = performance.now();
      if (n >= peakHold) {
        peakHold = n;
        peakT = now;
      } else if (now - peakT > 900) peakHold = Math.max(0, peakHold - 0.02);
      g.clearRect(0, 0, c.width, c.height);
      const sh = c.height / segments;
      for (let i = 0; i < segments; i++) {
        const frac = (i + 1) / segments;
        const lit = frac <= level + 0.001;
        const isPeak = Math.abs(frac - Math.ceil(peakHold * segments) / segments) < 1e-6 && peakHold > 0.02;
        const col = frac > 0.9 ? [255, 74, 58] : frac > 0.72 ? [255, 179, 71] : [155, 225, 93];
        g.fillStyle = lit || isPeak ? `rgb(${col.join(',')})` : `rgba(${col.join(',')},0.12)`;
        g.fillRect(0, c.height - (i + 1) * sh + 1, c.width, sh - 2 * dpr);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [get, height, width, segments]);
  return <canvas ref={ref} style={{ width, height, display: 'block' }} />;
}

/** Analog VU meter with needle (canvas, rAF). */
export function VuMeter({ get, width = 56, height = 38, label = 'VU' }: { get: () => number; width?: number; height?: number; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = width * dpr;
    c.height = height * dpr;
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    let raf = 0;
    let needle = 0;
    let vel = 0;
    const cx = width / 2;
    const cy = height * 1.18;
    const R = height * 0.98;
    const a0 = -0.82;
    const a1 = 0.82;
    const draw = () => {
      const v = get();
      const db = v > 0 ? 20 * Math.log10(v) : -60;
      const target = Math.max(0, Math.min(1, (db + 26) / 29));
      // ballistic needle: spring + damping
      vel += (target - needle) * 0.18;
      vel *= 0.62;
      needle += vel;
      g.clearRect(0, 0, width, height);
      const grad = g.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#fbf3dc');
      grad.addColorStop(1, '#e8d9b2');
      g.fillStyle = grad;
      g.fillRect(0, 0, width, height);
      // scale
      g.lineWidth = 1;
      for (let i = 0; i <= 10; i++) {
        const f = i / 10;
        const a = a0 + (a1 - a0) * f - Math.PI / 2;
        const red = f > 0.78;
        g.strokeStyle = red ? '#c0392b' : '#3a332a';
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * (R - (i % 5 === 0 ? 7 : 4)), cy + Math.sin(a) * (R - (i % 5 === 0 ? 7 : 4)));
        g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        g.stroke();
      }
      g.strokeStyle = '#c0392b';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(cx, cy, R - 1, a0 + (a1 - a0) * 0.78 - Math.PI / 2, a1 - Math.PI / 2);
      g.stroke();
      g.fillStyle = '#3a332a';
      g.font = '600 7px "Barlow Condensed", sans-serif';
      g.textAlign = 'center';
      g.fillText(label, cx, height - 5);
      // needle
      const a = a0 + (a1 - a0) * Math.max(-0.02, Math.min(1.04, needle)) - Math.PI / 2;
      g.strokeStyle = '#1b1712';
      g.lineWidth = 1.1;
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * (R + 1), cy + Math.sin(a) * (R + 1));
      g.stroke();
      // glass sheen
      const sh = g.createLinearGradient(0, 0, 0, height);
      sh.addColorStop(0, 'rgba(255,255,255,.35)');
      sh.addColorStop(0.4, 'rgba(255,255,255,0)');
      g.fillStyle = sh;
      g.fillRect(0, 0, width, height);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [get, width, height, label]);
  return <canvas ref={ref} style={{ width, height, display: 'block' }} />;
}

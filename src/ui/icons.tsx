// Original logo and iconography for Pocket Studio PS-1.

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <svg viewBox={compact ? '0 0 52 40' : '0 0 150 40'} aria-label="Pocket Studio">
      {/* stripe motif: amber / orange / green */}
      <g transform="skewX(-18)">
        <rect x="14" y="7" width="5" height="26" fill="#ffb347" />
        <rect x="21" y="7" width="5" height="26" fill="#ff7a2f" />
        <rect x="28" y="7" width="5" height="26" fill="#8fbf57" />
      </g>
      {!compact && (
        <>
          <text x="36" y="21" fontFamily="'Barlow Condensed', sans-serif" fontWeight={800} fontStyle="italic" fontSize="19" letterSpacing="1" fill="#2a2622">
            POCKET
          </text>
          <text x="36" y="34" fontFamily="'Barlow Condensed', sans-serif" fontWeight={600} fontSize="11.5" letterSpacing="4.2" fill="#2a2622">
            STUDIO
          </text>
          <rect x="104" y="9" width="30" height="14" rx="2" fill="#2a2622" />
          <text x="119" y="20" textAnchor="middle" fontFamily="'Share Tech Mono', monospace" fontSize="10" fill="#ffb347">
            PS-1
          </text>
          <text x="104" y="33" fontFamily="'Barlow Condensed', sans-serif" fontWeight={600} fontSize="6.5" letterSpacing="1.2" fill="#5d574d">
            WORKSTATION
          </text>
        </>
      )}
    </svg>
  );
}

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const Icon = {
  play: () => (
    <svg viewBox="0 0 20 20"><path d="M6 4 L16 10 L6 16 Z" fill="currentColor" /></svg>
  ),
  stop: () => (
    <svg viewBox="0 0 20 20"><rect x="5" y="5" width="10" height="10" rx="1" fill="currentColor" /></svg>
  ),
  rec: () => (
    <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="5.5" fill="currentColor" /></svg>
  ),
  loop: () => (
    <svg viewBox="0 0 20 20"><path {...S} d="M4 8 V7 a3 3 0 0 1 3-3 h7 l-2-2 M16 12 v1 a3 3 0 0 1-3 3 H6 l2 2 M14 4 l-2 2" /></svg>
  ),
  metro: () => (
    <svg viewBox="0 0 20 20"><path {...S} d="M7 17 L9 3 h2 l2 14 Z M10 12 L15 5" /></svg>
  ),
  rewind: () => (
    <svg viewBox="0 0 20 20"><path d="M10 5 L3 10 L10 15 Z M17 5 L10 10 L17 15 Z" fill="currentColor" /></svg>
  ),
  menu: () => (
    <svg viewBox="0 0 20 20" width="18" height="18"><path {...S} d="M4 6 h12 M4 10 h12 M4 14 h12" /></svg>
  ),
  undo: () => (
    <svg viewBox="0 0 20 20"><path {...S} d="M7 5 L3 9 L7 13 M3 9 h9 a4 4 0 0 1 0 8 h-3" /></svg>
  ),
  redo: () => (
    <svg viewBox="0 0 20 20"><path {...S} d="M13 5 L17 9 L13 13 M17 9 H8 a4 4 0 0 0 0 8 h3" /></svg>
  ),
  keys: () => (
    <svg viewBox="0 0 22 16" className="ico"><rect x="1" y="1" width="20" height="14" rx="1.5" {...S} strokeWidth={1.3} /><path d="M6 1 v8 M11 1 v8 M16 1 v8" stroke="currentColor" strokeWidth={2.4} /><path d="M6 9 v6 M11 9 v6 M16 9 v6" stroke="currentColor" strokeWidth={1} /></svg>
  ),
  drums: () => (
    <svg viewBox="0 0 22 16" className="ico">{[0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => <rect key={`${r}${c}`} x={1 + c * 5.2} y={1 + r * 5} width={4.2} height={4} rx={.8} fill="currentColor" opacity={r === 1 && c === 2 ? 1 : .55} />))}</svg>
  ),
  mixer: () => (
    <svg viewBox="0 0 22 16" className="ico"><path d="M4 1 v14 M11 1 v14 M18 1 v14" stroke="currentColor" strokeWidth={1} /><rect x="2" y="8" width="4" height="3" fill="currentColor" /><rect x="9" y="3" width="4" height="3" fill="currentColor" /><rect x="16" y="10" width="4" height="3" fill="currentColor" /></svg>
  ),
  arranger: () => (
    <svg viewBox="0 0 22 16" className="ico"><rect x="1" y="2" width="9" height="3" fill="currentColor" /><rect x="7" y="7" width="12" height="3" fill="currentColor" opacity=".7" /><rect x="3" y="12" width="7" height="3" fill="currentColor" opacity=".5" /><rect x="12" y="12" width="8" height="3" fill="currentColor" opacity=".5" /></svg>
  ),
  lab: () => (
    <svg viewBox="0 0 22 16" className="ico"><path {...S} strokeWidth={1.4} d="M1 8 q2.5 -7 5 0 t5 0 M12 12 l2 -8 2 8 2 -8 2 8" /></svg>
  ),
  power: () => (
    <svg viewBox="0 0 24 24" width="34" height="34"><path {...S} strokeWidth={2.4} d="M12 3 v8 M7 6.5 a7.5 7.5 0 1 0 10 0" /></svg>
  ),
  plus: () => <svg viewBox="0 0 20 20"><path {...S} d="M10 4 v12 M4 10 h12" /></svg>,
  minus: () => <svg viewBox="0 0 20 20"><path {...S} d="M4 10 h12" /></svg>,
  copy: () => <svg viewBox="0 0 20 20"><rect x="7" y="7" width="9" height="9" rx="1" {...S} /><path {...S} d="M4 13 V5 a1 1 0 0 1 1-1 h8" /></svg>,
  trash: () => <svg viewBox="0 0 20 20"><path {...S} d="M4 6 h12 M8 6 V4 h4 v2 M6 6 l1 10 h6 l1-10" /></svg>,
  split: () => <svg viewBox="0 0 20 20"><path {...S} d="M10 3 v14 M4 7 l3 3 -3 3 M16 7 l-3 3 3 3" /></svg>,
  edit: () => <svg viewBox="0 0 20 20"><path {...S} d="M4 16 l1-4 8-8 3 3 -8 8 Z" /></svg>,
  gear: () => <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="2.5" {...S} /><path {...S} d="M10 2 v3 M10 15 v3 M2 10 h3 M15 10 h3 M4.3 4.3 l2.1 2.1 M13.6 13.6 l2.1 2.1 M4.3 15.7 l2.1-2.1 M13.6 6.4 l2.1-2.1" /></svg>,
  mic: () => <svg viewBox="0 0 20 20"><rect x="7.5" y="3" width="5" height="9" rx="2.5" {...S} /><path {...S} d="M5 10 a5 5 0 0 0 10 0 M10 15 v2" /></svg>,
  wave: () => <svg viewBox="0 0 20 20"><path {...S} d="M2 10 h2 l1-4 2 9 2-12 2 14 2-10 2 6 1-3 h2" /></svg>,
  note: () => <svg viewBox="0 0 20 20"><path {...S} d="M8 15 V4 l8-2 v11" /><circle cx="6" cy="15" r="2" fill="currentColor" /><circle cx="14" cy="13" r="2" fill="currentColor" /></svg>,
  export: () => <svg viewBox="0 0 20 20"><path {...S} d="M10 3 v10 M6 7 l4-4 4 4 M4 13 v3 h12 v-3" /></svg>,
};

export function WaveIcon({ type }: { type: string }) {
  const paths: Record<string, string> = {
    sine: 'M2 10 Q6 2 10 10 T18 10',
    triangle: 'M2 10 L6 4 L14 16 L18 10',
    sawtooth: 'M2 14 L10 4 L10 14 L18 4 L18 14',
    square: 'M2 14 V5 H10 V14 H18 V5',
    pulse: 'M2 14 V5 H5 V14 H10 V5 H13 V14 H18',
    noise: 'M2 10 L3 6 L4 13 L5 8 L6 15 L7 4 L8 12 L9 7 L10 14 L11 5 L12 11 L13 8 L14 15 L15 6 L16 12 L17 9 L18 10',
  };
  return (
    <svg viewBox="0 0 20 20" width="22" height="16"><path d={paths[type] ?? paths.sine} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" /></svg>
  );
}

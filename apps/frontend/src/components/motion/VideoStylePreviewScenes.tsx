import React from 'react';

export function renderVectorStyleScene(
  id: string,
  swatches: [string, string, string],
  dur: (s: number) => string,
): React.ReactNode {
  const [, c2, c3] = swatches;
  switch (id) {
    case 'auto':
      return (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#070B14]">
          <div className="absolute h-36 w-36 rounded-full bg-blue-600/30 blur-3xl" style={{ animation: `nxp-pulse ${dur(2.8)} ease-in-out infinite` }} />
          <div className="absolute h-28 w-28 translate-x-10 translate-y-6 rounded-full bg-emerald-500/25 blur-3xl" style={{ animation: `nxp-float ${dur(2.4)} ease-in-out infinite` }} />
          <svg viewBox="0 0 180 120" className="relative h-28 w-44">
            <defs>
              <linearGradient id="nxAutoG" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="100%" stopColor="#10B981" />
              </linearGradient>
            </defs>
            <g opacity="0.25" stroke="#64748B" strokeWidth="0.7">
              <line x1="10" y1="20" x2="170" y2="20" />
              <line x1="10" y1="60" x2="170" y2="60" />
              <line x1="10" y1="100" x2="170" y2="100" />
              <line x1="45" y1="10" x2="45" y2="110" />
              <line x1="90" y1="10" x2="90" y2="110" />
              <line x1="135" y1="10" x2="135" y2="110" />
            </g>
            <path d="M24 90 C 56 88, 66 36, 92 52 S 126 24, 156 30" fill="none" stroke="url(#nxAutoG)" strokeWidth="2.8" strokeLinecap="round" strokeDasharray="180" style={{ animation: `nxp-dash ${dur(2.2)} ease-in-out infinite` }} />
            <rect x="64" y="34" width="52" height="52" rx="14" fill="#0D1321" fillOpacity="0.9" stroke="url(#nxAutoG)" strokeWidth="1.6" />
            <path d="M80 72 V48 L100 72 V48" fill="none" stroke="url(#nxAutoG)" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="80" cy="48" r="3" fill="#38BDF8" />
            <circle cx="100" cy="72" r="3" fill="#10B981" />
          </svg>
        </div>
      );
    case 'custom':
      return (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0D1321]">
          <div className="absolute inset-0 opacity-20" style={{ backgroundImage: 'radial-gradient(#94A3B8 1px, transparent 1px)', backgroundSize: '16px 16px' }} />
          <svg viewBox="0 0 180 120" className="relative h-28 w-44">
            <rect x="22" y="18" width="136" height="84" rx="14" fill="#111A2E" stroke="#38BDF8" strokeOpacity="0.5" strokeDasharray="6 4" strokeWidth="1.5" />
            <path d="M44 76 L72 48 L96 68 L118 42 L138 64" fill="none" stroke="#F472B6" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ animation: `nxp-dash ${dur(2.1)} ease-in-out infinite` }} />
            <circle cx="54" cy="36" r="7" fill="#F472B6" />
            <circle cx="72" cy="36" r="7" fill="#38BDF8" />
            <circle cx="90" cy="36" r="7" fill="#10B981" />
          </svg>
        </div>
      );
    case 'apple_keynote':
      return (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0A0A0C]">
          <div className="absolute h-28 w-40 rounded-full bg-blue-500/35 blur-3xl" style={{ animation: `nxp-pulse ${dur(2.4)} ease-in-out infinite` }} />
          <div className="relative flex flex-col items-center gap-2.5">
            <div className="rounded-full border border-white/25 bg-white/10 px-5 py-2 text-xs font-semibold tracking-tight text-white shadow-2xl backdrop-blur-xl" style={{ animation: `nxp-float ${dur(2.2)} ease-in-out infinite` }}>
              NEXUS · Keynote
            </div>
            <div className="flex gap-1.5">
              <span className="h-1.5 w-8 rounded-full bg-white/80" />
              <span className="h-1.5 w-2 rounded-full bg-blue-400" />
              <span className="h-1.5 w-2 rounded-full bg-white/30" />
            </div>
          </div>
        </div>
      );
    case 'aave_fintech':
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-white px-4">
          <div className="flex items-baseline gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Growth</span>
            <span className="font-mono text-2xl font-extrabold tracking-tight text-violet-600" style={{ animation: `nxp-pulse ${dur(1.8)} ease-in-out infinite` }}>+248%</span>
          </div>
          <svg viewBox="0 0 150 56" className="h-14 w-36">
            {[0, 1, 2, 3, 4, 5].map((i) => {
              const hs = [18, 28, 22, 38, 34, 48];
              const h = hs[i];
              return <rect key={i} x={10 + i * 22} y={52 - h} width="14" height={h} rx="4" fill={i % 2 ? c3 : c2} style={{ transformOrigin: 'bottom', animation: `nxp-bars ${dur(1.5)} ${i * 0.1}s ease-in-out infinite` }} />;
            })}
          </svg>
        </div>
      );
    case 'duolingo_playful':
      return (
        <div className="flex h-full w-full items-center justify-center p-3" style={{ animation: `nxp-flip ${dur(2.2)} infinite` }}>
          <div className="flex flex-col items-center gap-1.5 rounded-2xl border-b-4 border-sky-700 bg-sky-500 px-5 py-3 text-white shadow-xl" style={{ animation: `nxp-float ${dur(1.1)} ease-in-out infinite` }}>
            <span className="text-sm font-black tracking-tight">BOOM! 3D</span>
            <span className="rounded-full bg-white/25 px-2 py-0.5 text-[10px] font-bold">+100 XP</span>
          </div>
        </div>
      );
    case 'linear_dark_saas':
      return (
        <div className="flex h-full w-full items-center justify-center bg-[#0B0C10] p-4">
          <div className="w-44 space-y-2 rounded-xl border border-white/15 bg-[#121520] p-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="h-2 w-16 rounded bg-indigo-400/90" />
              <span className="h-2 w-5 rounded bg-emerald-400/80" />
            </div>
            <div className="h-2 w-full rounded bg-white/15" style={{ animation: `nxp-pulse ${dur(1.8)} ease-in-out infinite` }} />
            <div className="h-2 w-3/4 rounded bg-white/10" />
            <div className="flex gap-1.5 pt-1">
              <div className="h-4 flex-1 rounded bg-white/[0.06] border border-white/10" />
              <div className="h-4 w-10 rounded bg-indigo-500/80" />
            </div>
          </div>
        </div>
      );
    case 'cyber_neon_3d':
      return (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#050814]">
          <div className="absolute inset-0 opacity-30" style={{ backgroundImage: 'linear-gradient(#00F5D433 1px,transparent 1px),linear-gradient(90deg,#A855F733 1px,transparent 1px)', backgroundSize: '18px 18px', transform: 'perspective(200px) rotateX(60deg) scale(1.6)' }} />
          <svg viewBox="0 0 120 100" className="relative h-24 w-28" style={{ animation: `nxp-pan ${dur(2.4)} ease-in-out infinite` }}>
            <polygon points="60,10 100,32 100,68 60,90 20,68 20,32" fill="#00F5D418" stroke="#00F5D4" strokeWidth="2.2" />
            <polygon points="60,26 84,40 84,60 60,74 36,60 36,40" fill="#A855F728" stroke="#A855F7" strokeWidth="1.8" />
          </svg>
        </div>
      );
    case 'vox_explainer':
      return (
        <div className="flex h-full w-full flex-col justify-center gap-2 bg-[#F5F0E1] px-5 text-stone-900">
          <div className="text-[10px] font-bold uppercase tracking-widest text-stone-500">Visual Explainer</div>
          <div className="font-serif text-lg font-black leading-tight">
            <span className="bg-yellow-300 px-1.5">KEY</span> INSIGHT
          </div>
          <div className="h-0.5 w-20 bg-stone-900" />
        </div>
      );
    case 'nelvo_warm_glow':
      return (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0F0C0A]">
          <div className="absolute h-28 w-36 rounded-full bg-amber-500/30 blur-3xl" style={{ animation: `nxp-pulse ${dur(2)} ease-in-out infinite` }} />
          <div className="relative w-40 rounded-xl border border-amber-400/30 bg-black/60 p-3 backdrop-blur">
            <div className="text-[11px] font-medium text-amber-100">Prompt na żywo…</div>
            <div className="mt-2 h-1.5 w-24 rounded-full bg-amber-400/40" />
            <div className="mt-1.5 h-3 w-3 rounded-full border-2 border-amber-200 bg-amber-400 shadow" style={{ animation: `nxp-cursor ${dur(1.9)} ease-in-out infinite` }} />
          </div>
        </div>
      );
    case 'strivio_fitness':
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-[#0A0A0A] px-4">
          <div className="text-2xl font-black tracking-tight text-rose-500" style={{ animation: `nxp-pulse ${dur(0.95)} ease-in-out infinite` }}>148 BPM</div>
          <svg viewBox="0 0 140 28" className="h-7 w-36">
            <path d="M2 14 H34 L44 4 L54 24 L64 10 L74 14 H138" fill="none" stroke="#FF3B5C" strokeWidth="2.6" strokeLinecap="round" strokeDasharray="160" style={{ animation: `nxp-dash ${dur(1.5)} linear infinite` }} />
          </svg>
        </div>
      );
    case 'swiss_brutalist':
      return (
        <div className="flex h-full w-full items-center justify-center bg-[#F8FAFC] p-4">
          <div className="grid w-40 grid-cols-3 border-2 border-black text-black">
            <div className="col-span-2 border-r-2 border-black p-2.5 text-lg font-black leading-none tracking-tight">GRID<br />01</div>
            <div className="flex items-end bg-red-500 p-2 text-[10px] font-black text-white">CUT</div>
          </div>
        </div>
      );
    case 'google_maps_flyover':
      return (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#07121F]">
          <div className="absolute inset-0 opacity-35" style={{ backgroundImage: 'linear-gradient(#38BDF844 1px,transparent 1px),linear-gradient(90deg,#38BDF844 1px,transparent 1px)', backgroundSize: '18px 18px', transform: 'perspective(180px) rotateX(58deg) scale(1.6)' }} />
          <svg viewBox="0 0 160 80" className="relative h-20 w-40">
            <path d="M16 64 Q 62 10, 138 24" fill="none" stroke="#38BDF8" strokeWidth="3.2" strokeLinecap="round" strokeDasharray="150" style={{ animation: `nxp-dash ${dur(1.9)} linear infinite` }} />
            <circle cx="16" cy="64" r="4" fill="#38BDF8" />
            <circle cx="138" cy="24" r="6" fill="#22D3EE" style={{ animation: `nxp-pulse ${dur(1.2)} ease-in-out infinite` }} />
          </svg>
        </div>
      );
    case 'retro_terminal':
      return (
        <div className="flex h-full w-full flex-col justify-center bg-[#050B07] px-4 font-mono text-[11px] leading-relaxed text-emerald-400">
          <div>&gt; nexus render --3d</div>
          <div>&gt; cdp: connected</div>
          <div className="text-amber-400">&gt; ok: 0 API cost <span style={{ animation: `nxp-blink ${dur(0.9)} step-end infinite` }}>█</span></div>
        </div>
      );
    case 'luxury_gold_noir':
      return (
        <div className="relative flex h-full w-full items-center justify-center bg-[#09090B]">
          <div className="relative overflow-hidden rounded-xl border border-amber-400/50 px-5 py-3 text-center">
            <div className="text-xs font-semibold tracking-[0.3em] text-amber-300">NEXUS</div>
            <div className="mt-1 text-[9px] tracking-[0.2em] text-emerald-400/90">PRO STUDIO</div>
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-amber-200/35 to-transparent" style={{ animation: `nxp-shine ${dur(2.2)} linear infinite` }} />
          </div>
        </div>
      );
    case 'pastel_bento':
      return (
        <div className="flex h-full w-full items-center justify-center bg-[#F8F7FF] p-4">
          <div className="grid w-40 grid-cols-2 gap-2">
            {['#C4B5FD', '#99F6E4', '#FDE68A', '#FBCFE8'].map((bg, i) => (
              <div key={i} className="h-9 rounded-xl shadow-sm" style={{ background: bg, animation: `nxp-float ${dur(1.8)} ${i * 0.14}s ease-in-out infinite` }} />
            ))}
          </div>
        </div>
      );
    case 'kinetic_bw':
      return (
        <div className="flex h-full w-full items-center justify-center text-2xl font-black tracking-tighter" style={{ animation: `nxp-bw ${dur(1.3)} infinite` }}>
          NEXUS
        </div>
      );
    default:
      return (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0B1020]">
          <div className="absolute h-32 w-32 -translate-x-6 rounded-full bg-blue-400/50 blur-3xl" style={{ animation: `nxp-pan ${dur(2.8)} ease-in-out infinite` }} />
          <div className="absolute h-28 w-28 translate-x-7 rounded-full bg-fuchsia-400/45 blur-3xl" style={{ animation: `nxp-float ${dur(2.4)} ease-in-out infinite` }} />
          <div className="relative rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white backdrop-blur-md">Aurora Mesh</div>
        </div>
      );
  }
}

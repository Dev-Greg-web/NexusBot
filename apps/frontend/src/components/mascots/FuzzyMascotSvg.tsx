import { useId } from 'react';
import type { FuzzyMascotId } from '../../types/bot';
import type { MascotMaterialPalette } from '../../utils/mascotColor';
import { FUZZY_SHAPES } from './fuzzyShapes';

interface FuzzyMascotSvgProps {
  icon: FuzzyMascotId;
  palette: MascotMaterialPalette;
}

export function FuzzyMascotSvg({ icon, palette }: FuzzyMascotSvgProps) {
  const uid = useId().replace(/:/g, '');
  const shape = FUZZY_SHAPES[icon] ?? FUZZY_SHAPES['fuzzy-circle'];

  const bodyGradId = `${uid}-fbody`;
  const sheenGradId = `${uid}-fsheen`;
  const aoGradId = `${uid}-fao`;
  const rimGradId = `${uid}-frim`;
  const fuzzFilterId = `${uid}-fuzz`;
  const texFilterId = `${uid}-ftex`;
  const eyeGradId = `${uid}-feye`;
  const groundGradId = `${uid}-fgnd`;
  const clipId = `${uid}-fclip`;

  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="block h-full w-full overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={bodyGradId} cx="35%" cy="26%" r="76%" fx="30%" fy="22%">
          <stop offset="0%" stopColor={palette.highlight} />
          <stop offset="30%" stopColor={palette.light} />
          <stop offset="64%" stopColor={palette.mid} />
          <stop offset="88%" stopColor={palette.shadow} />
          <stop offset="100%" stopColor={palette.deep} />
        </radialGradient>

        {/* Broad, soft matte studio sheen (no sharp plastic highlight) */}
        <radialGradient id={sheenGradId} cx="36%" cy="26%" r="78%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.24" />
          <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>

        <radialGradient id={aoGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.deep} stopOpacity="0.52" />
          <stop offset="100%" stopColor={palette.deep} stopOpacity="0" />
        </radialGradient>

        <linearGradient id={rimGradId} x1="16" y1="12" x2="84" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.highlight} stopOpacity="0.48" />
          <stop offset="50%" stopColor={palette.light} stopOpacity="0.16" />
          <stop offset="100%" stopColor={palette.deep} stopOpacity="0.34" />
        </linearGradient>

        {/* Cream / off-white plush felt eye gradient */}
        <radialGradient id={eyeGradId} cx="38%" cy="30%" r="74%">
          <stop offset="0%" stopColor="#FFFDF7" />
          <stop offset="65%" stopColor="#EFEADD" />
          <stop offset="100%" stopColor="#CFC6B3" />
        </radialGradient>

        <radialGradient id={groundGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.deep} stopOpacity="0.32" />
          <stop offset="65%" stopColor={palette.deep} stopOpacity="0.12" />
          <stop offset="100%" stopColor={palette.deep} stopOpacity="0" />
        </radialGradient>

        {/* Visible silhouette fuzz / plush fur edge */}
        <filter id={fuzzFilterId} x="-16%" y="-16%" width="132%" height="132%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.65 0.65"
            numOctaves="1"
            seed="7"
            result="noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale="4.6"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>

        {/* Interior plush fiber texture */}
        <filter id={texFilterId} x="0%" y="0%" width="100%" height="100%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.58 1.25"
            numOctaves="1"
            seed="11"
            result="fibers"
          />
          <feColorMatrix in="fibers" type="saturate" values="0" result="gray" />
          <feComponentTransfer in="gray">
            <feFuncR type="linear" slope="1.7" intercept="-0.35" />
            <feFuncG type="linear" slope="1.7" intercept="-0.35" />
            <feFuncB type="linear" slope="1.7" intercept="-0.35" />
          </feComponentTransfer>
        </filter>

        <clipPath id={clipId}>
          <path d={shape.bodyPath} />
        </clipPath>
      </defs>

      <ellipse
        cx={shape.shadowBase.cx}
        cy={shape.shadowBase.cy}
        rx={shape.shadowBase.rx}
        ry={shape.shadowBase.ry}
        fill={`url(#${groundGradId})`}
      />

      {/* Plush body with visible fuzzy silhouette & inner fiber texture */}
      <g filter={`url(#${fuzzFilterId})`}>
        <path d={shape.bodyPath} fill={`url(#${bodyGradId})`} />
        <path
          d={shape.bodyPath}
          stroke={palette.light}
          strokeOpacity="0.46"
          strokeWidth="3.2"
          fill="none"
        />
        <g clipPath={`url(#${clipId})`}>
          <ellipse
            cx={shape.aoEllipse.cx}
            cy={shape.aoEllipse.cy}
            rx={shape.aoEllipse.rx}
            ry={shape.aoEllipse.ry}
            fill={`url(#${aoGradId})`}
            opacity={shape.aoEllipse.opacity ?? 0.32}
          />
          <rect
            x="0"
            y="0"
            width="100"
            height="100"
            filter={`url(#${texFilterId})`}
            opacity="0.36"
            style={{ mixBlendMode: 'soft-light' }}
          />
          <path d={shape.highlightPath} fill={`url(#${sheenGradId})`} />
          <rect x="0" y="0" width="100" height="100" fill={`url(#${sheenGradId})`} />
        </g>
        <path d={shape.bodyPath} stroke={`url(#${rimGradId})`} strokeWidth="1" fill="none" />
      </g>

      {/* Separate smooth eye layer OUTSIDE fur filter & body gradient */}
      {shape.eyes.map((eye, idx) => (
        <g
          key={idx}
          transform={eye.rotate ? `rotate(${eye.rotate} ${eye.cx} ${eye.cy})` : undefined}
        >
          <ellipse
            cx={eye.cx + 0.45}
            cy={eye.cy + 1.15}
            rx={eye.rx * 1.32}
            ry={eye.ry * 1.18}
            fill={palette.deep}
            fillOpacity="0.42"
          />
          <ellipse cx={eye.cx} cy={eye.cy} rx={eye.rx} ry={eye.ry} fill={`url(#${eyeGradId})`} />
        </g>
      ))}
    </svg>
  );
}

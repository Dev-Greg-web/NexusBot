import { useId } from 'react';
import type { ClayMascotId } from '../../types/bot';
import type { MascotMaterialPalette } from '../../utils/mascotColor';
import { CLAY_SHAPES } from './clayShapes';

interface ClayMascotSvgProps {
  icon: ClayMascotId;
  palette: MascotMaterialPalette;
}

export function ClayMascotSvg({ icon, palette }: ClayMascotSvgProps) {
  const uid = useId().replace(/:/g, '');
  const shape = CLAY_SHAPES[icon] ?? CLAY_SHAPES.cloud;

  const bodyGradId = `${uid}-body`;
  const bounceGradId = `${uid}-bounce`;
  const specGradId = `${uid}-spec`;
  const rimGradId = `${uid}-rim`;
  const aoGradId = `${uid}-ao`;
  const groundGradId = `${uid}-gnd`;
  const fuzzFilterId = `${uid}-fuzz`;
  const texFilterId = `${uid}-tex`;
  const clipId = `${uid}-clip`;

  if (icon === 'star') {
    const ambientGradId = `${uid}-star-ambient`;
    const starBodyId = `${uid}-star-body`;
    const starRimId = `${uid}-star-rim`;
    const starEyeId = `${uid}-star-eye`;
    const starEyeGlossId = `${uid}-star-eye-gloss`;
    const starBloomId = `${uid}-star-bloom`;

    return (
      <svg
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="block h-full w-full overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={ambientGradId} cx="50%" cy="51%" r="50%">
            <stop offset="0%" stopColor="#f7da7c" stopOpacity="0.78" />
            <stop offset="32%" stopColor="#d4a63a" stopOpacity="0.52" />
            <stop offset="62%" stopColor="#7c6324" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#101114" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={starBodyId} cx="50%" cy="46%" r="54%">
            <stop offset="0%" stopColor="#f7f7f2" />
            <stop offset="56%" stopColor="#f6f4e8" />
            <stop offset="84%" stopColor="#fbf3d5" />
            <stop offset="100%" stopColor="#ffe7a1" />
          </radialGradient>
          <linearGradient id={starRimId} x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
            <stop offset="62%" stopColor="#fff4c4" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#ffe085" stopOpacity="0.9" />
          </linearGradient>
          <linearGradient id={starEyeId} x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor="#3c3730" />
            <stop offset="42%" stopColor="#2c2822" />
            <stop offset="76%" stopColor="#3a332b" />
            <stop offset="100%" stopColor="#25211b" />
          </linearGradient>
          <radialGradient id={starEyeGlossId} cx="50%" cy="38%" r="60%">
            <stop offset="0%" stopColor="#f3efe6" stopOpacity="0.95" />
            <stop offset="58%" stopColor="#d4cec1" stopOpacity="0.78" />
            <stop offset="100%" stopColor="#4e483f" stopOpacity="0" />
          </radialGradient>
          <filter id={starBloomId} x="-55%" y="-55%" width="210%" height="210%">
            <feGaussianBlur in="SourceGraphic" stdDeviation="6.5" result="b1" />
            <feColorMatrix
              in="b1"
              type="matrix"
              values="1.05 0 0 0 0.04  0 0.88 0 0 0.02  0 0 0.36 0 0  0 0 0 0.92 0"
              result="g1"
            />
            <feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="b2" />
            <feColorMatrix
              in="b2"
              type="matrix"
              values="1.06 0 0 0 0.06  0 0.94 0 0 0.04  0 0 0.56 0 0  0 0 0 0.88 0"
              result="g2"
            />
            <feMerge>
              <feMergeNode in="g1" />
              <feMergeNode in="g2" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <circle cx="50" cy="51" r="72" fill={`url(#${ambientGradId})`} />
        <g filter={`url(#${starBloomId})`}>
          <path
            d={shape.bodyPath}
            fill={`url(#${starBodyId})`}
            stroke={`url(#${starRimId})`}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </g>
        {shape.eyes.map((eye, idx) => (
          <g key={idx}>
            <ellipse cx={eye.cx} cy={eye.cy} rx={eye.rx} ry={eye.ry} fill={`url(#${starEyeId})`} />
            <ellipse
              cx={eye.cx}
              cy={eye.cy - 2.6}
              rx={1.65}
              ry={3.35}
              fill={`url(#${starEyeGlossId})`}
            />
          </g>
        ))}
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="block h-full w-full overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={bodyGradId} cx="34%" cy="25%" r="76%" fx="28%" fy="20%">
          <stop offset="0%" stopColor={palette.highlight} />
          <stop offset="30%" stopColor={palette.light} />
          <stop offset="64%" stopColor={palette.mid} />
          <stop offset="88%" stopColor={palette.shadow} />
          <stop offset="100%" stopColor={palette.deep} />
        </radialGradient>

        <radialGradient id={bounceGradId} cx="78%" cy="82%" r="54%">
          <stop offset="0%" stopColor={palette.rim} stopOpacity="0.28" />
          <stop offset="100%" stopColor={palette.rim} stopOpacity="0" />
        </radialGradient>

        {/* Broad, soft matte studio sheen (no sharp plastic highlight) */}
        <radialGradient id={specGradId} cx="36%" cy="26%" r="78%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.24" />
          <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={rimGradId} x1="18" y1="12" x2="82" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.highlight} stopOpacity="0.48" />
          <stop offset="48%" stopColor={palette.rim} stopOpacity="0.16" />
          <stop offset="100%" stopColor={palette.deep} stopOpacity="0.34" />
        </linearGradient>

        <radialGradient id={aoGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.deep} stopOpacity="0.52" />
          <stop offset="100%" stopColor={palette.deep} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={groundGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.deep} stopOpacity="0.34" />
          <stop offset="65%" stopColor={palette.deep} stopOpacity="0.14" />
          <stop offset="100%" stopColor={palette.deep} stopOpacity="0" />
        </radialGradient>

        {/* Visible silhouette fuzz / plush fur edge */}
        <filter id={fuzzFilterId} x="-16%" y="-16%" width="132%" height="132%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.65 0.65"
            numOctaves="1"
            seed="5"
            result="noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale="4.2"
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
            seed="9"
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

      {/* Soft 3D mascot body with visible fuzzy silhouette & inner fiber texture */}
      <g filter={`url(#${fuzzFilterId})`}>
        <path d={shape.bodyPath} fill={`url(#${bodyGradId})`} />
        <path
          d={shape.bodyPath}
          stroke={palette.light}
          strokeOpacity="0.44"
          strokeWidth="3"
          fill="none"
        />
        <g clipPath={`url(#${clipId})`}>
          <rect x="0" y="0" width="100" height="100" fill={`url(#${bounceGradId})`} />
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
            opacity="0.34"
            style={{ mixBlendMode: 'soft-light' }}
          />
          <path d={shape.highlightPath} fill={`url(#${specGradId})`} />
          <rect x="0" y="0" width="100" height="100" fill={`url(#${specGradId})`} />
          {icon === 'leaf' && (
            <path
              d="M27 72C42 56 59 38 77 25"
              stroke={palette.deep}
              strokeOpacity="0.18"
              strokeWidth="2.4"
              strokeLinecap="round"
              fill="none"
            />
          )}
        </g>
        <path d={shape.bodyPath} stroke={`url(#${rimGradId})`} strokeWidth="1.2" fill="none" />
      </g>

      {/* Separate smooth eye layer OUTSIDE fur filter & body gradient */}
      {shape.eyes.map((eye, idx) => (
        <g
          key={idx}
          transform={eye.rotate ? `rotate(${eye.rotate} ${eye.cx} ${eye.cy})` : undefined}
        >
          <ellipse
            cx={eye.cx + 0.35}
            cy={eye.cy + 0.95}
            rx={eye.rx * 1.28}
            ry={eye.ry * 1.16}
            fill={palette.deep}
            fillOpacity="0.3"
          />
          <ellipse cx={eye.cx} cy={eye.cy} rx={eye.rx} ry={eye.ry} fill="#14151A" />
          <ellipse
            cx={eye.cx - eye.rx * 0.28}
            cy={eye.cy - eye.ry * 0.34}
            rx={eye.rx * 0.3}
            ry={eye.ry * 0.22}
            fill="#FFFFFF"
            fillOpacity="0.72"
          />
        </g>
      ))}
    </svg>
  );
}

import React from 'react';
import {
  AbsoluteFill,
  Img,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

export type CaptionStyle = 'minimal' | 'hormozi' | 'tech';

export interface ReelWord {
  word: string;
  start: number;
  end: number;
}

export interface ReelIcon {
  word: string;
  start: number;
  end: number;
  file: string;
  name?: string;
}

export interface ReelCallout {
  text: string;
  start: number;
  end: number;
}

export type ReelScene =
  | { type: 'talking_head'; start: number; end: number }
  | {
      type: 'dark_motion';
      start: number;
      end: number;
      eyebrow?: string;
      headline: string;
      accent?: string;
      bigNumber?: string;
    }
  | {
      type: 'light_halftone';
      start: number;
      end: number;
      headline: string;
      accent?: string;
      showCursor?: boolean;
      showWave?: boolean;
    }
  | {
      type: 'card_stack';
      start: number;
      end: number;
      items: string[];
    };

export interface DynamicReelProps {
  durationSec: number;
  style?: CaptionStyle;
  transparentBg?: boolean;
  words: ReelWord[];
  icons?: ReelIcon[];
  callouts?: ReelCallout[];
  scenes?: ReelScene[];
}

const WORDS_PER_CHUNK = 4;

const ProgressBar: React.FC<{ progress: number; styleVariant: CaptionStyle }> = ({
  progress,
  styleVariant,
}) => (
  <div
    style={{
      position: 'absolute',
      top: 120,
      left: 80,
      right: 80,
      height: 6,
      borderRadius: 999,
      backgroundColor: 'rgba(255, 255, 255, 0.22)',
      overflow: 'hidden',
    }}
  >
    <div
      style={{
        height: '100%',
        width: `${Math.max(0, Math.min(100, progress * 100))}%`,
        borderRadius: 999,
        backgroundColor:
          styleVariant === 'hormozi'
            ? '#FACC15'
            : styleVariant === 'tech'
              ? '#38BDF8'
              : '#FFFFFF',
      }}
    />
  </div>
);

const CalloutCard: React.FC<{ text: string; pop: number; styleVariant: CaptionStyle }> = ({
  text,
  pop,
  styleVariant,
}) => (
  <div
    style={{
      position: 'absolute',
      top: 180,
      alignSelf: 'center',
      padding: '14px 28px',
      borderRadius: 20,
      backgroundColor:
        styleVariant === 'tech'
          ? 'rgba(5, 12, 24, 0.82)'
          : 'rgba(15, 23, 42, 0.65)',
      backdropFilter: 'blur(12px)',
      border:
        styleVariant === 'hormozi'
          ? '2px solid #FACC15'
          : styleVariant === 'tech'
            ? '2px solid rgba(56, 189, 248, 0.7)'
            : '1px solid rgba(255, 255, 255, 0.22)',
      color: styleVariant === 'hormozi' ? '#FACC15' : '#FFFFFF',
      fontSize: 44,
      fontWeight: 700,
      letterSpacing: '-0.01em',
      transform: `translateY(${(1 - pop) * -14}px) scale(${0.92 + 0.08 * pop})`,
      boxShadow: '0 10px 28px rgba(0, 0, 0, 0.3)',
    }}
  >
    {text}
  </div>
);

const DarkGradientMotionScene: React.FC<{
  scene: Extract<ReelScene, { type: 'dark_motion' }>;
  pop: number;
}> = ({ scene, pop }) => (
  <AbsoluteFill
    style={{
      background: 'radial-gradient(circle at 50% 35%, #1e6bff 0%, #0e3fd6 45%, #020824 100%)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: '0 90px',
      textAlign: 'center',
    }}
  >
    {scene.eyebrow ? (
      <div
        style={{
          fontSize: 38,
          fontStyle: 'italic',
          fontFamily: '"Georgia", serif',
          color: 'rgba(255, 255, 255, 0.8)',
          marginBottom: 18,
          transform: `translateY(${(1 - pop) * 18}px)`,
        }}
      >
        {scene.eyebrow}
      </div>
    ) : null}
    {scene.bigNumber ? (
      <div
        style={{
          fontSize: 240,
          fontWeight: 700,
          lineHeight: 0.95,
          color: '#f7f4a8',
          letterSpacing: '-0.04em',
          marginBottom: 24,
          transform: `scale(${0.86 + 0.14 * pop})`,
        }}
      >
        {scene.bigNumber}
      </div>
    ) : null}
    <div
      style={{
        fontSize: 72,
        fontWeight: 700,
        lineHeight: 1.12,
        color: '#FFFFFF',
        letterSpacing: '-0.02em',
        transform: `translateY(${(1 - pop) * 24}px)`,
      }}
    >
      {scene.headline}
    </div>
  </AbsoluteFill>
);

const LightHalftoneMotionScene: React.FC<{
  scene: Extract<ReelScene, { type: 'light_halftone' }>;
  pop: number;
  frame: number;
}> = ({ scene, pop, frame }) => (
  <AbsoluteFill
    style={{
      backgroundColor: '#f4f5fa',
      backgroundImage: 'radial-gradient(rgba(19, 44, 150, 0.12) 1.5px, transparent 1.5px)',
      backgroundSize: '20px 20px',
      justifyContent: 'center',
      alignItems: 'center',
      padding: '0 90px',
      textAlign: 'center',
    }}
  >
    <div
      style={{
        fontSize: 74,
        fontWeight: 700,
        lineHeight: 1.12,
        color: '#081754',
        letterSpacing: '-0.025em',
        transform: `translateY(${(1 - pop) * 22}px)`,
      }}
    >
      {scene.headline}
      {scene.showCursor ? (
        <span style={{ opacity: Math.floor(frame / 10) % 2 === 0 ? 1 : 0, color: '#132c96' }}>|</span>
      ) : null}
    </div>
    {scene.showWave ? (
      <svg width="420" height="36" viewBox="0 0 420 36" style={{ marginTop: 28 }}>
        <path
          d="M 8 24 Q 110 4, 210 20 T 412 16"
          fill="none"
          stroke="#132c96"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray="440"
          strokeDashoffset={Math.max(0, 440 * (1 - pop))}
        />
      </svg>
    ) : null}
  </AbsoluteFill>
);

const CardStackFlipScene: React.FC<{
  scene: Extract<ReelScene, { type: 'card_stack' }>;
  currentTime: number;
}> = ({ scene, currentTime }) => {
  const dur = Math.max(0.5, scene.end - scene.start);
  const perCard = dur / Math.max(1, scene.items.length);
  const activeIdx = Math.min(
    scene.items.length - 1,
    Math.max(0, Math.floor((currentTime - scene.start) / perCard)),
  );
  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#f4f5fa',
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      {scene.items.map((item, idx) => {
        const offset = idx - activeIdx;
        return (
          <div
            key={`${idx}-${item}`}
            style={{
              position: 'absolute',
              width: 720,
              height: 400,
              borderRadius: 36,
              backgroundColor: '#FFFFFF',
              boxShadow: '0 24px 60px rgba(8, 23, 84, 0.16)',
              border: '1px solid rgba(8, 23, 84, 0.08)',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              fontSize: 82,
              fontWeight: 700,
              color: idx === activeIdx ? '#081754' : 'rgba(8, 23, 84, 0.35)',
              transform: `translateY(${offset * 28}px) rotate(${offset * 3}deg) scale(${1 - Math.abs(offset) * 0.06})`,
              zIndex: scene.items.length - Math.abs(offset),
            }}
          >
            {item}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

export const DynamicReel: React.FC<DynamicReelProps> = ({
  durationSec,
  style = 'minimal',
  transparentBg = true,
  words = [],
  icons = [],
  callouts = [],
  scenes = [],
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentTime = frame / fps;

  const activeWordIdx = words.findIndex(
    (w) => currentTime >= w.start && currentTime <= w.end,
  );
  const effectiveIdx =
    activeWordIdx >= 0
      ? activeWordIdx
      : words.findIndex((w) => w.start > currentTime) - 1;
  const clampedIdx = Math.max(0, effectiveIdx);
  const chunkStart = Math.floor(clampedIdx / WORDS_PER_CHUNK) * WORDS_PER_CHUNK;
  const chunk = words.slice(chunkStart, chunkStart + WORDS_PER_CHUNK);

  const chunkStartFrame = Math.round((chunk[0]?.start ?? 0) * fps);
  const pop = spring({
    frame: Math.max(0, frame - chunkStartFrame),
    fps,
    config: { damping: 16, stiffness: 180, mass: 0.7 },
  });

  const activeIcon = icons.find(
    (ic) => currentTime >= ic.start && currentTime <= Math.max(ic.end + 0.4, ic.start + 0.8),
  );
  const activeCallout = callouts.find(
    (c) => currentTime >= c.start && currentTime <= c.end,
  );
  const progress = Math.max(0, Math.min(1, currentTime / Math.max(0.1, durationSec)));

  const containerStyle: React.CSSProperties = {
    backgroundColor: transparentBg ? 'transparent' : '#0B0F17',
    justifyContent: 'flex-end',
    alignItems: 'center',
    // Safe Zone 9:16 (above TikTok / Reels / Shorts bottom UI)
    paddingBottom: 340,
    paddingLeft: 80,
    paddingRight: 80,
    fontFamily:
      style === 'tech'
        ? '"Tactic Sans", "JetBrains Mono", "Consolas", monospace'
        : style === 'hormozi'
          ? '"Cubano", "Inter", "Segoe UI", sans-serif'
          : '"SF Pro Display", "Inter", "Segoe UI", sans-serif',
  };

  const activeScene = scenes.find(
    (s) => currentTime >= s.start && currentTime <= s.end,
  );

  if (activeScene && activeScene.type !== 'talking_head') {
    const sceneFrame = Math.max(0, frame - Math.round(activeScene.start * fps));
    const scenePop = spring({
      frame: sceneFrame,
      fps,
      config: { damping: 16, stiffness: 170, mass: 0.7 },
    });
    if (activeScene.type === 'dark_motion') {
      return (
        <>
          <DarkGradientMotionScene scene={activeScene} pop={scenePop} />
          <ProgressBar progress={progress} styleVariant={style} />
        </>
      );
    }
    if (activeScene.type === 'light_halftone') {
      return (
        <>
          <LightHalftoneMotionScene scene={activeScene} pop={scenePop} frame={frame} />
          <ProgressBar progress={progress} styleVariant={style} />
        </>
      );
    }
    if (activeScene.type === 'card_stack') {
      return (
        <>
          <CardStackFlipScene scene={activeScene} currentTime={currentTime} />
          <ProgressBar progress={progress} styleVariant={style} />
        </>
      );
    }
  }

  const pillStyle: React.CSSProperties =
    style === 'minimal'
      ? {
          padding: '8px 16px',
        }
      : style === 'tech'
        ? {
            backgroundColor: 'rgba(5, 12, 24, 0.78)',
            borderRadius: 16,
            padding: '18px 30px',
            border: '2px solid rgba(56, 189, 248, 0.65)',
            boxShadow: '0 0 28px rgba(56, 189, 248, 0.25)',
          }
        : {
            padding: '10px 20px',
          };

  return (
    <AbsoluteFill style={containerStyle}>
      <style>{`
        @font-face {
          font-family: 'SF Pro Display';
          src: url('${staticFile('fonts/SFPRODISPLAYREGULAR.OTF')}') format('opentype');
          font-weight: 400;
          font-style: normal;
          font-display: swap;
        }
        @font-face {
          font-family: 'SF Pro Display';
          src: url('${staticFile('fonts/SFPRODISPLAYMEDIUM.OTF')}') format('opentype');
          font-weight: 500;
          font-style: normal;
          font-display: swap;
        }
        @font-face {
          font-family: 'SF Pro Display';
          src: url('${staticFile('fonts/SFPRODISPLAYBOLD.OTF')}') format('opentype');
          font-weight: 700;
          font-style: normal;
          font-display: swap;
        }
      `}</style>
      <ProgressBar progress={progress} styleVariant={style} />
      {activeCallout ? (
        <CalloutCard text={activeCallout.text} pop={pop} styleVariant={style} />
      ) : null}
      {activeIcon ? (
        <div
          style={{
            marginBottom: 28,
            transform: `scale(${0.85 + 0.15 * pop})`,
          }}
        >
          <Img
            src={activeIcon.file}
            style={{ width: 96, height: 96, objectFit: 'contain' }}
          />
        </div>
      ) : null}

      {chunk.length > 0 ? (
        <div
          style={{
            ...pillStyle,
            transform: `translateY(${(1 - pop) * 18}px) scale(${0.96 + 0.04 * pop})`,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: style === 'hormozi' ? '14px 20px' : '10px 16px',
            maxWidth: 940,
            textAlign: 'center',
          }}
        >
          {chunk.map((w, idx) => {
            const globalIdx = chunkStart + idx;
            const isActive = globalIdx === activeWordIdx;
            const color =
              style === 'minimal'
                ? isActive
                  ? '#FFFFFF'
                  : 'rgba(255, 255, 255, 0.72)'
                : style === 'hormozi'
                  ? isActive
                    ? '#FACC15'
                    : '#FFFFFF'
                  : isActive
                    ? '#38BDF8'
                    : '#E2E8F0';
            return (
              <span
                key={`${globalIdx}-${w.word}`}
                style={{
                  fontSize: style === 'hormozi' ? 76 : style === 'tech' ? 58 : 62,
                  fontWeight: style === 'minimal' ? 600 : 800,
                  lineHeight: 1.15,
                  letterSpacing: style === 'minimal' ? '-0.02em' : '0.01em',
                  color,
                  textTransform: style === 'hormozi' ? 'uppercase' : 'none',
                  textShadow:
                    style === 'hormozi'
                      ? '0 6px 0 #000, 0 10px 24px rgba(0,0,0,0.6)'
                      : '0 2px 12px rgba(0, 0, 0, 0.35)',
                  transform: isActive ? 'scale(1.06)' : 'scale(1)',
                  transition: 'color 80ms ease, transform 80ms ease',
                }}
              >
                {w.word}
              </span>
            );
          })}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

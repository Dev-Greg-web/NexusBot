import React from 'react';
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { CinematicStyleIR, ProgressRevealSceneIR } from './types';

interface Props {
  scene: ProgressRevealSceneIR;
  style: CinematicStyleIR;
  durationInFrames: number;
}

export const ProgressRevealScene: React.FC<Props> = ({ scene, style, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;

  const fillEnd = Math.max(24, Math.round(durationInFrames * 0.62));
  const pct = interpolate(frame, [8, fillEnd], [scene.fromPct, scene.toPct], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const doneProgress = Math.max(0, frame - (fillEnd - 4));
  const doneSpring = spring({ frame: doneProgress, fps, config: { damping: 14, stiffness: 145 } });
  const enterSpring = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const shimmerX = interpolate(frame, [8, fillEnd], [-40, 125], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const burstOpacity = interpolate(frame, [fillEnd - 3, fillEnd + 5, fillEnd + 22], [0, 0.85, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const continuousScale = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [1.0, 1.06]);
  const bgShift = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, 16]);
  const barWidth = isPortrait ? Math.round(width * 0.8) : Math.min(820, Math.round(width * 0.68));

  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(circle at ${44 + bgShift * 0.7}% ${44 + bgShift * 0.35}%, ${style.primaryColor}28, ${style.bgColor} 66%)`,
        fontFamily: `'${style.fontFamily}', system-ui, sans-serif`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: `${Math.round(height * 0.1)}px ${Math.round(width * 0.08)}px`,
        transform: `scale(${continuousScale.toFixed(4)})`,
        overflow: 'hidden',
      }}
    >
      {/* Completion glow burst */}
      {burstOpacity > 0.01 && (
        <AbsoluteFill
          style={{
            background: `radial-gradient(circle at 50% 50%, ${style.primaryColor}66, ${style.accentColor}22 36%, transparent 68%)`,
            opacity: burstOpacity,
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Label + numeric readout */}
      <div
        style={{
          width: barWidth,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          marginBottom: 18,
          opacity: enterSpring,
          transform: `translateY(${interpolate(enterSpring, [0, 1], [18, 0]).toFixed(1)}px)`,
        }}
      >
        <span style={{ fontSize: isPortrait ? 26 : 22, fontWeight: 500, color: 'rgba(226,232,240,0.86)' }}>
          {scene.label}
        </span>
        <span style={{ fontSize: isPortrait ? 44 : 38, fontWeight: 700, color: '#F8FAFC', fontVariantNumeric: 'tabular-nums' }}>
          {Math.round(pct)}%
        </span>
      </div>

      {/* Glass progress bar */}
      <div
        style={{
          position: 'relative',
          width: barWidth,
          height: isPortrait ? 34 : 28,
          borderRadius: 999,
          padding: 4,
          background: 'rgba(255,255,255,0.06)',
          border: '1px solid rgba(255,255,255,0.16)',
          backdropFilter: 'blur(16px)',
          boxShadow: `0 18px 50px rgba(0,0,0,0.5), 0 0 32px ${style.primaryColor}24`,
          overflow: 'hidden',
          opacity: enterSpring,
        }}
      >
        <div
          style={{
            position: 'relative',
            width: `${Math.max(0, Math.min(100, pct)).toFixed(2)}%`,
            height: '100%',
            borderRadius: 999,
            background: `linear-gradient(90deg, ${style.accentColor}, ${style.primaryColor}, #ffffff)`,
            boxShadow: `0 0 24px ${style.primaryColor}`,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: `linear-gradient(100deg, transparent ${shimmerX - 18}%, rgba(255,255,255,0.65) ${shimmerX}%, transparent ${shimmerX + 18}%)`,
            }}
          />
        </div>
      </div>

      {/* Completion reveal */}
      <div
        style={{
          marginTop: isPortrait ? 42 : 34,
          textAlign: 'center',
          opacity: doneSpring,
          transform: `translateY(${interpolate(doneSpring, [0, 1], [26, 0]).toFixed(1)}px) scale(${interpolate(doneSpring, [0, 1], [0.94, 1]).toFixed(3)})`,
        }}
      >
        <div
          style={{
            fontSize: isPortrait ? 58 : 50,
            fontWeight: 700,
            color: '#F8FAFC',
            letterSpacing: '-0.03em',
            textShadow: `0 0 30px ${style.primaryColor}55`,
          }}
        >
          {scene.doneText}
        </div>
        {scene.brandText && (
          <div
            style={{
              marginTop: 14,
              fontSize: isPortrait ? 22 : 18,
              fontWeight: 600,
              letterSpacing: '0.2em',
              textTransform: 'uppercase',
              color: style.primaryColor,
            }}
          >
            {scene.brandText}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

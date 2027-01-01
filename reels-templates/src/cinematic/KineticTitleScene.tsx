import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { CameraMotionBlur } from '@remotion/motion-blur';
import type { CinematicStyleIR, KineticTitleSceneIR } from './types';

interface Props {
  scene: KineticTitleSceneIR;
  style: CinematicStyleIR;
  durationInFrames: number;
}

const PARTICLES = Array.from({ length: 18 }, (_, i) => ({
  id: i,
  x: (i * 19 + 11) % 100,
  y: (i * 29 + 7) % 100,
  size: 2 + (i % 3) * 1.6,
  speed: 0.4 + (i % 5) * 0.18,
}));

export const KineticTitleScene: React.FC<Props> = ({ scene, style, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;
  const words = scene.words && scene.words.length > 0 ? scene.words : scene.headline.split(/\s+/).filter(Boolean);
  const emphasisLower = (scene.emphasisWord ?? '').trim().toLowerCase();
  const padX = Math.round(width * 0.1);
  const padY = Math.round(height * 0.1);

  const bgShift = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, 36]);
  const continuousScale = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [1.0, 1.06]);
  const bgStyle: React.CSSProperties =
    scene.backgroundStyle === 'mesh'
      ? {
          background: `radial-gradient(circle at ${22 + bgShift * 0.4}% 24%, ${style.primaryColor}33, transparent 44%), radial-gradient(circle at ${78 - bgShift * 0.35}% 76%, ${style.accentColor}30, transparent 48%), ${style.bgColor}`,
        }
      : scene.backgroundStyle === 'radial_glow'
        ? {
            background: `radial-gradient(circle at 50% ${46 + bgShift * 0.2}%, ${style.primaryColor}38, ${style.bgColor} 64%)`,
          }
        : {
            background: `linear-gradient(${130 + bgShift * 0.8}deg, ${style.bgColor} 0%, ${style.primaryColor}26 48%, ${style.accentColor}2c 100%)`,
          };

  const kickerSpring = spring({ frame, fps, config: { damping: 18, stiffness: 130 } });
  const fontSize = isPortrait
    ? words.length > 5 ? 62 : 76
    : words.length > 5 ? 64 : 82;

  return (
    <AbsoluteFill
      style={{
        ...bgStyle,
        fontFamily: `'${style.fontFamily}', system-ui, sans-serif`,
        overflow: 'hidden',
        justifyContent: 'center',
        alignItems: 'center',
        padding: `${padY}px ${padX}px`,
      }}
    >
      {/* Subtle architectural grid */}
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)`,
          backgroundSize: isPortrait ? '56px 56px' : '68px 68px',
          opacity: 0.65,
          pointerEvents: 'none',
        }}
      />

      {/* Ambient floating particles */}
      {PARTICLES.map((p) => {
        const py = (p.y - frame * p.speed * 0.18 + 100) % 100;
        return (
          <div
            key={p.id}
            style={{
              position: 'absolute',
              left: `${p.x}%`,
              top: `${py}%`,
              width: p.size,
              height: p.size,
              borderRadius: '50%',
              background: p.id % 2 === 0 ? style.primaryColor : style.accentColor,
              opacity: 0.45,
              boxShadow: `0 0 10px ${style.primaryColor}`,
              pointerEvents: 'none',
            }}
          />
        );
      })}

      <CameraMotionBlur shutterAngle={135} samples={4}>
        <AbsoluteFill
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            padding: `${padY}px ${padX}px`,
            transform: `scale(${continuousScale.toFixed(4)})`,
            zIndex: 2,
          }}
        >
          {scene.kicker && (
            <div
              style={{
                marginBottom: 22,
                padding: '8px 18px',
                borderRadius: 999,
                border: `1px solid ${style.primaryColor}55`,
                background: `${style.primaryColor}16`,
                fontSize: isPortrait ? 18 : 16,
                fontWeight: 600,
                letterSpacing: '0.18em',
                textTransform: 'uppercase',
                color: style.primaryColor,
                opacity: kickerSpring,
                transform: `translateY(${interpolate(kickerSpring, [0, 1], [16, 0]).toFixed(1)}px)`,
              }}
            >
              {scene.kicker}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: isPortrait ? '12px 18px' : '12px 22px',
              maxWidth: isPortrait ? '100%' : '86%',
            }}
          >
            {words.map((word, idx) => {
              const s = spring({ frame: Math.max(0, frame - 3 - idx * 4), fps, config: { damping: 14, stiffness: 155 } });
              const cleanWord = word.replace(/[.,!?;:]/g, '').toLowerCase();
              const isEmphasis = Boolean(emphasisLower) && cleanWord === emphasisLower;
              return (
                <span
                  key={`${word}-${idx}`}
                  style={{
                    display: 'inline-block',
                    fontSize,
                    fontWeight: 700,
                    lineHeight: 1.04,
                    letterSpacing: '-0.035em',
                    color: isEmphasis ? style.primaryColor : '#F8FAFC',
                    textShadow: isEmphasis
                      ? `0 0 38px ${style.primaryColor}88, 0 8px 28px rgba(0,0,0,0.45)`
                      : '0 8px 30px rgba(0,0,0,0.4)',
                    opacity: s,
                    transform: `translateY(${interpolate(s, [0, 1], [48, 0]).toFixed(1)}px) scale(${interpolate(s, [0, 1], [0.92, 1]).toFixed(3)})`,
                  }}
                >
                  {word}
                </span>
              );
            })}
          </div>
        </AbsoluteFill>
      </CameraMotionBlur>
    </AbsoluteFill>
  );
};

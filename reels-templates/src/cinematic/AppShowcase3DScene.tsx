import React from 'react';
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { AppShowcase3DSceneIR, CinematicStyleIR } from './types';

interface Props {
  scene: AppShowcase3DSceneIR;
  style: CinematicStyleIR;
  durationInFrames: number;
}

export const AppShowcase3DScene: React.FC<Props> = ({ scene, style, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;
  const accent = scene.accentColor || style.primaryColor;

  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 105 } });
  const progress = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });

  const rotX = interpolate(progress, [0, 1], [Math.min(18, scene.cameraTilt.rotateX + 4), Math.max(-10, scene.cameraTilt.rotateX - 5)]);
  const rotY = interpolate(progress, [0, 1], [scene.cameraTilt.rotateY - 7, scene.cameraTilt.rotateY + 7]);
  const zoom = interpolate(progress, [0, 1], [0.95, scene.zoomTarget ?? 1.07]);
  const bgPan = interpolate(progress, [0, 1], [0, 18]);
  const sweepX = interpolate(frame, [8, Math.max(24, durationInFrames - 8)], [-120, 220], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const searchStr = scene.searchText ?? '';
  const typedLen = searchStr
    ? Math.floor(interpolate(frame, [10, Math.max(28, durationInFrames * 0.52)], [0, searchStr.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }))
    : 0;
  const cursorOn = Math.floor(frame / 10) % 2 === 0;
  const frameW = isPortrait ? width * 0.84 : Math.min(width * 0.72, 1120);

  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(circle at ${20 + bgPan}% 18%, ${accent}28, transparent 44%), radial-gradient(circle at ${80 - bgPan}% 82%, ${style.accentColor}24, transparent 46%), ${style.bgColor}`,
        fontFamily: `'${style.fontFamily}', system-ui, sans-serif`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: `${Math.round(height * 0.08)}px ${Math.round(width * 0.08)}px`,
        overflow: 'hidden',
      }}
    >
      {/* Headline above 3D frame — generous gap so subtitle never touches window dots */}
      <div style={{ textAlign: 'center', marginBottom: isPortrait ? 64 : 44, opacity: enter, transform: `translateY(${interpolate(enter, [0, 1], [24, 0]).toFixed(1)}px)`, zIndex: 3 }}>
        <div style={{ fontSize: isPortrait ? 52 : 44, fontWeight: 700, color: '#F8FAFC', letterSpacing: '-0.03em', lineHeight: 1.08 }}>
          {scene.headline}
        </div>
        {scene.subheadline && (
          <div style={{ marginTop: 12, fontSize: isPortrait ? 24 : 20, color: 'rgba(226,232,240,0.78)', fontWeight: 400 }}>
            {scene.subheadline}
          </div>
        )}
      </div>

      {/* 3D Perspective Glass Device/Window */}
      <div style={{ perspective: '1200px', width: '100%', display: 'flex', justifyContent: 'center' }}>
        <div
          style={{
            position: 'relative',
            width: frameW,
            padding: isPortrait ? 28 : 30,
            borderRadius: 30,
            background: 'linear-gradient(150deg, rgba(20, 26, 46, 0.88), rgba(8, 11, 22, 0.94))',
            border: `1px solid ${accent}4a`,
            boxShadow: `0 40px 100px rgba(0,0,0,0.65), 0 0 65px ${accent}24`,
            transformStyle: 'preserve-3d',
            transform: `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale(${(zoom * enter).toFixed(3)})`,
            overflow: 'hidden',
          }}
        >
          {/* Specular light sweep */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: `linear-gradient(115deg, transparent ${sweepX - 24}%, rgba(255,255,255,0.14) ${sweepX}%, transparent ${sweepX + 24}%)`,
              pointerEvents: 'none',
            }}
          />

          {/* Window chrome dots */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 20 }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#FB7185' }} />
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#FBBF24' }} />
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#34D399' }} />
          </div>

          {/* Search bar with typing effect */}
          {searchStr && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: isPortrait ? '16px 20px' : '14px 20px',
                borderRadius: 16,
                background: 'rgba(15, 23, 42, 0.9)',
                border: `1px solid ${accent}66`,
                marginBottom: 22,
                fontSize: isPortrait ? 24 : 21,
                color: '#F1F5F9',
              }}
            >
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: accent, boxShadow: `0 0 12px ${accent}` }} />
              <span>{searchStr.slice(0, typedLen)}</span>
              <span style={{ width: 2.5, height: isPortrait ? 26 : 22, background: accent, opacity: cursorOn ? 1 : 0 }} />
            </div>
          )}

          {/* Glassmock cards */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isPortrait || scene.mockCards.length === 1 ? '1fr' : 'repeat(2, minmax(0, 1fr))',
              gap: 16,
            }}
          >
            {scene.mockCards.map((card, idx) => {
              const cardSpring = spring({ frame: Math.max(0, frame - 8 - idx * 8), fps, config: { damping: 14, stiffness: 130 } });
              const cardFloat = Math.sin((frame + idx * 14) * 0.06) * 3;
              return (
                <div
                  key={`${card.title}-${idx}`}
                  style={{
                    padding: isPortrait ? '20px 22px' : '18px 22px',
                    borderRadius: 20,
                    background: 'rgba(255,255,255,0.048)',
                    border: '1px solid rgba(255,255,255,0.12)',
                    transform: `translateY(${(interpolate(cardSpring, [0, 1], [34, 0]) + cardFloat).toFixed(1)}px) scale(${interpolate(cardSpring, [0, 1], [0.94, 1]).toFixed(3)})`,
                    opacity: cardSpring,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: isPortrait ? 24 : 20, fontWeight: 600, color: '#F8FAFC' }}>{card.title}</span>
                    {card.badge && (
                      <span
                        style={{
                          padding: '4px 10px',
                          borderRadius: 999,
                          fontSize: isPortrait ? 15 : 13,
                          fontWeight: 600,
                          color: accent,
                          background: `${accent}1f`,
                          border: `1px solid ${accent}44`,
                        }}
                      >
                        {card.badge}
                      </span>
                    )}
                  </div>
                  {card.metric && (
                    <div style={{ marginTop: 10, fontSize: isPortrait ? 40 : 34, fontWeight: 700, color: '#ffffff', letterSpacing: '-0.02em' }}>
                      {card.metric}
                    </div>
                  )}
                  {card.description && (
                    <div style={{ marginTop: 6, fontSize: isPortrait ? 19 : 16, color: 'rgba(203,213,225,0.78)', lineHeight: 1.35 }}>
                      {card.description}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

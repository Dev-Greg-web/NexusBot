import React from 'react';
import { AbsoluteFill, interpolate } from 'remotion';
import type { CinematicStyleIR } from './types';

interface Props {
  style: CinematicStyleIR;
  progress: number;
  currentPitch: number;
  currentBearing: number;
}

const PROCEDURAL_BUILDINGS = Array.from({ length: 28 }, (_, i) => {
  const row = Math.floor(i / 7);
  const col = i % 7;
  const seed = ((i * 37 + 13) % 19) / 19;
  return {
    id: i,
    left: 6 + col * 13.5 + (row % 2 === 0 ? 1.5 : -1),
    top: 10 + row * 21,
    width: 7.5 + seed * 4.5,
    height: 11 + seed * 8,
    glow: i % 5 === 0,
    elevation: 18 + seed * 56,
  };
});

export const Map3DFallbackGrid: React.FC<Props> = ({ style, progress, currentPitch, currentBearing }) => (
  <AbsoluteFill
    style={{
      background: `radial-gradient(circle at 50% 42%, ${style.primaryColor}26, ${style.bgColor} 68%)`,
      perspective: '1100px',
      overflow: 'hidden',
    }}
  >
    <div
      style={{
        position: 'absolute',
        inset: '-25% -20%',
        transformStyle: 'preserve-3d',
        transform: `rotateX(${currentPitch.toFixed(2)}deg) rotateZ(${(currentBearing * 0.35).toFixed(2)}deg) translate3d(${interpolate(progress, [0, 1], [-55, 35]).toFixed(1)}px, ${interpolate(progress, [0, 1], [65, -45]).toFixed(1)}px, 0) scale(${interpolate(progress, [0, 1], [1.05, 1.28]).toFixed(3)})`,
        backgroundImage: `linear-gradient(${style.primaryColor}2e 1px, transparent 1px), linear-gradient(90deg, ${style.primaryColor}2e 1px, transparent 1px)`,
        backgroundSize: '64px 64px',
      }}
    >
      {PROCEDURAL_BUILDINGS.map((b) => (
        <div
          key={b.id}
          style={{
            position: 'absolute',
            left: `${b.left}%`,
            top: `${b.top}%`,
            width: `${b.width}%`,
            height: `${b.height}%`,
            borderRadius: 6,
            background: b.glow
              ? `linear-gradient(155deg, ${style.primaryColor}52, rgba(15,23,42,0.92))`
              : 'linear-gradient(155deg, rgba(30,41,59,0.92), rgba(9,13,26,0.96))',
            border: `1px solid ${b.glow ? `${style.primaryColor}aa` : 'rgba(148,163,184,0.22)'}`,
            boxShadow: b.glow ? `0 0 28px ${style.primaryColor}45` : '0 10px 26px rgba(0,0,0,0.45)',
            transform: `translateZ(${b.elevation.toFixed(0)}px)`,
          }}
        />
      ))}
    </div>
  </AbsoluteFill>
);

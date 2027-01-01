import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';

export interface ParticleFieldProps {
  count?: number;
  seed?: number;
  color?: string;
  secondaryColor?: string;
  speed?: number;
  maxSize?: number;
  opacity?: number;
  mode?: 'drift' | 'depth_parallax';
}

interface ParticleSpec {
  x: number;
  y: number;
  z: number;
  size: number;
  phase: number;
  driftX: number;
  driftY: number;
  useSecondary: boolean;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ParticleField: React.FC<ParticleFieldProps> = ({
  count = 48,
  seed = 1337,
  color = '#38BDF8',
  secondaryColor = '#A78BFA',
  speed = 1,
  maxSize = 5,
  opacity = 0.72,
  mode = 'depth_parallax',
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const t = (frame / Math.max(1, fps)) * speed;

  const particles = useMemo<ParticleSpec[]>(() => {
    const rng = createMulberry32(seed);
    const out: ParticleSpec[] = [];
    const safeCount = Math.max(4, Math.min(180, Math.round(count)));
    for (let i = 0; i < safeCount; i++) {
      const z = 0.25 + rng() * 0.75;
      out.push({
        x: rng(),
        y: rng(),
        z,
        size: 1.5 + rng() * (maxSize - 1.5) * z,
        phase: rng() * Math.PI * 2,
        driftX: (rng() - 0.5) * 0.08 * z,
        driftY: -(0.02 + rng() * 0.06) * z,
        useSecondary: rng() > 0.55,
      });
    }
    return out;
  }, [count, maxSize, seed]);

  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {particles.map((p, idx) => {
          const parallax = mode === 'depth_parallax' ? Math.sin(t * 0.4 + p.z) * 0.03 * p.z : 0;
          const nx = (((p.x + p.driftX * t + parallax) % 1) + 1) % 1;
          const ny = (((p.y + p.driftY * t) % 1) + 1) % 1;
          const twinkle = 0.55 + 0.45 * Math.sin(t * 2.2 + p.phase);
          return (
            <circle
              key={idx}
              cx={nx * width}
              cy={ny * height}
              r={p.size}
              fill={p.useSecondary ? secondaryColor : color}
              opacity={opacity * p.z * twinkle}
            />
          );
        })}
      </svg>
    </AbsoluteFill>
  );
};

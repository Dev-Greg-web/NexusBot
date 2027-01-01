import React from 'react';
import { AbsoluteFill, Composition, registerRoot, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { MotionFonts } from './motionFonts';

export type MotionCanvasAspect = '9:16' | '16:9' | '1:1';

export interface MotionCanvasProps extends Record<string, unknown> {
  aspectRatio: MotionCanvasAspect;
  durationSec: 6 | 10 | 15 | 30;
  fps: 30 | 60;
  title?: string;
}

const DIMENSIONS: Record<MotionCanvasAspect, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
};

const FallbackCanvas: React.FC<MotionCanvasProps> = ({ title = 'NEXUS Motion Studio' }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 150 } });
  return (
    <AbsoluteFill
      style={{
        background: 'radial-gradient(circle at 50% 35%, #1d4ed8 0%, #091536 52%, #030712 100%)',
        justifyContent: 'center',
        alignItems: 'center',
        fontFamily: "'SF Pro Display', 'Inter', system-ui, sans-serif",
        color: '#F8FAFC',
        padding: 80,
        textAlign: 'center',
      }}
    >
      <MotionFonts />
      <div style={{ fontSize: 64, fontWeight: 700, transform: `scale(${0.92 + 0.08 * pop})`, letterSpacing: '-0.03em' }}>
        {title}
      </div>
    </AbsoluteFill>
  );
};

export const MotionStudioRoot: React.FC = () => (
  <Composition
    id="MotionStudioCanvas"
    component={FallbackCanvas}
    fps={30}
    width={1080}
    height={1920}
    durationInFrames={180}
    defaultProps={{ aspectRatio: '9:16', durationSec: 6, fps: 30, title: 'NEXUS Motion Studio' }}
    calculateMetadata={({ props }) => {
      const dims = DIMENSIONS[props.aspectRatio] ?? DIMENSIONS['9:16'];
      const fps = props.fps === 60 ? 60 : 30;
      const dur = [6, 10, 15, 30].includes(props.durationSec) ? props.durationSec : 6;
      return {
        width: dims.width,
        height: dims.height,
        fps,
        durationInFrames: Math.round(dur * fps),
      };
    }}
  />
);

registerRoot(MotionStudioRoot);

import React from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';

export type MaskShape = 'wipe_up' | 'wipe_right' | 'circle_iris' | 'split_horizontal';

export interface MaskRevealProps {
  children: React.ReactNode;
  shape?: MaskShape;
  startFrame?: number;
  durationFrames?: number;
  style?: React.CSSProperties;
}

export const MaskReveal: React.FC<MaskRevealProps> = ({
  children,
  shape = 'wipe_up',
  startFrame = 0,
  durationFrames = 24,
  style,
}) => {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [startFrame, startFrame + Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  let clipPath = 'inset(0% 0% 0% 0%)';
  if (shape === 'wipe_up') {
    const top = (1 - progress) * 100;
    clipPath = `inset(${top.toFixed(2)}% 0% 0% 0%)`;
  } else if (shape === 'wipe_right') {
    const right = (1 - progress) * 100;
    clipPath = `inset(0% ${right.toFixed(2)}% 0% 0%)`;
  } else if (shape === 'circle_iris') {
    const r = progress * 150;
    clipPath = `circle(${r.toFixed(2)}% at 50% 50%)`;
  } else if (shape === 'split_horizontal') {
    const inset = (1 - progress) * 50;
    clipPath = `inset(${inset.toFixed(2)}% 0% ${inset.toFixed(2)}% 0%)`;
  }

  return (
    <div style={{ width: '100%', height: '100%', clipPath, willChange: 'clip-path', ...style }}>
      {children}
    </div>
  );
};

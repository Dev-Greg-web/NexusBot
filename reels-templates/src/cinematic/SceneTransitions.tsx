import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { CameraMotionBlur } from '@remotion/motion-blur';
import type { MotionTransition } from './types';

interface Props {
  transitionIn: MotionTransition;
  durationInFrames: number;
  isFirst: boolean;
  isLast: boolean;
  overlapFrames?: number;
  children: React.ReactNode;
}

export const SceneTransitionWrapper: React.FC<Props> = ({
  transitionIn,
  durationInFrames,
  isFirst,
  isLast,
  overlapFrames = 12,
  children,
}) => {
  const frame = useCurrentFrame();
  const { width } = useVideoConfig();
  const trFrames = Math.min(15, Math.max(10, Math.min(overlapFrames, Math.round(durationInFrames * 0.2))));

  const enterP = isFirst
    ? 1
    : interpolate(frame, [0, trFrames], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      });

  const exitP = isLast
    ? 0
    : interpolate(frame, [durationInFrames - trFrames, durationInFrames], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.in(Easing.cubic),
      });

  let opacity = 1;
  let transform = 'none';
  let filter = 'none';
  let flashOpacity = 0;

  // Outgoing scenes stay opaque underneath while incoming scene slides/zooms/blurs on top (zero black gaps).
  if (transitionIn === 'cross_dissolve') {
    opacity = enterP;
    const scale = interpolate(enterP, [0, 1], [1.05, 1]) * interpolate(exitP, [0, 1], [1, 0.96]);
    transform = `scale(${scale.toFixed(4)})`;
  } else if (transitionIn === 'whip_pan') {
    const enterX = interpolate(enterP, [0, 1], [width * 0.42, 0]);
    const exitX = interpolate(exitP, [0, 1], [0, -width * 0.18]);
    const blur = Math.max((1 - enterP) * 14, exitP * 8);
    opacity = interpolate(enterP, [0, 0.3], [0.25, 1], { extrapolateRight: 'clamp' });
    transform = `translate3d(${(enterX + exitX).toFixed(1)}px, 0, 0) skewX(${((1 - enterP) * -5 + exitP * 3).toFixed(2)}deg)`;
    filter = blur > 0.4 ? `blur(${blur.toFixed(1)}px)` : 'none';
  } else if (transitionIn === 'flash_cut') {
    opacity = 1;
    flashOpacity = isFirst ? 0 : interpolate(frame, [0, 3, 10], [0.75, 0.25, 0], { extrapolateRight: 'clamp' });
    const scale = interpolate(enterP, [0, 1], [1.09, 1]) * interpolate(exitP, [0, 1], [1, 0.97]);
    transform = `scale(${scale.toFixed(4)})`;
  } else {
    // zoom_blur
    const enterScale = interpolate(enterP, [0, 1], [1.16, 1]);
    const exitScale = interpolate(exitP, [0, 1], [1, 0.92]);
    const blur = Math.max((1 - enterP) * 12, exitP * 7);
    opacity = interpolate(enterP, [0, 0.45], [0.15, 1], { extrapolateRight: 'clamp' });
    transform = `scale(${(enterScale * exitScale).toFixed(4)})`;
    filter = blur > 0.4 ? `blur(${blur.toFixed(1)}px)` : 'none';
  }

  const useMotionBlur = (transitionIn === 'zoom_blur' || transitionIn === 'whip_pan') && (enterP < 0.98 || exitP > 0.02);

  const inner = (
    <AbsoluteFill style={{ opacity, transform, filter, willChange: 'transform, opacity' }}>
      {children}
      {flashOpacity > 0.01 && (
        <AbsoluteFill
          style={{
            background: 'radial-gradient(circle at center, rgba(255,255,255,0.92), rgba(56,189,248,0.4) 45%, transparent 78%)',
            opacity: flashOpacity,
            pointerEvents: 'none',
          }}
        />
      )}
    </AbsoluteFill>
  );

  if (useMotionBlur) {
    return (
      <CameraMotionBlur shutterAngle={160} samples={4}>
        {inner}
      </CameraMotionBlur>
    );
  }
  return inner;
};

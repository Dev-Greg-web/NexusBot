import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { CameraMotionBlur } from '@remotion/motion-blur';
import type { MotionTransition } from './types';

interface Props {
  transitionIn: MotionTransition;
  durationInFrames: number;
  isFirst: boolean;
  isLast: boolean;
  children: React.ReactNode;
}

export const SceneTransitionWrapper: React.FC<Props> = ({
  transitionIn,
  durationInFrames,
  isFirst,
  isLast,
  children,
}) => {
  const frame = useCurrentFrame();
  const { width } = useVideoConfig();
  const trFrames = Math.min(16, Math.max(8, Math.round(durationInFrames * 0.16)));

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

  if (transitionIn === 'cross_dissolve') {
    opacity = Math.min(enterP, 1 - exitP);
    const scale = interpolate(enterP, [0, 1], [1.03, 1]) * interpolate(exitP, [0, 1], [1, 0.985]);
    transform = `scale(${scale.toFixed(4)})`;
  } else if (transitionIn === 'whip_pan') {
    const enterX = interpolate(enterP, [0, 1], [width * 0.28, 0]);
    const exitX = interpolate(exitP, [0, 1], [0, -width * 0.22]);
    const blur = Math.max((1 - enterP) * 14, exitP * 12);
    opacity = Math.min(interpolate(enterP, [0, 0.35], [0, 1], { extrapolateRight: 'clamp' }), 1 - exitP * 0.9);
    transform = `translate3d(${(enterX + exitX).toFixed(1)}px, 0, 0) skewX(${((1 - enterP) * -6 + exitP * 6).toFixed(2)}deg)`;
    filter = blur > 0.4 ? `blur(${blur.toFixed(1)}px)` : 'none';
  } else if (transitionIn === 'flash_cut') {
    opacity = isLast ? 1 : 1 - exitP * 0.35;
    flashOpacity = isFirst ? 0 : interpolate(frame, [0, 4, 12], [0.85, 0.35, 0], { extrapolateRight: 'clamp' });
    const scale = interpolate(enterP, [0, 1], [1.08, 1]);
    transform = `scale(${scale.toFixed(4)})`;
  } else {
    // zoom_blur
    const enterScale = interpolate(enterP, [0, 1], [1.14, 1]);
    const exitScale = interpolate(exitP, [0, 1], [1, 0.92]);
    const blur = Math.max((1 - enterP) * 12, exitP * 10);
    opacity = Math.min(interpolate(enterP, [0, 0.55], [0, 1], { extrapolateRight: 'clamp' }), 1 - exitP);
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
            background: 'radial-gradient(circle at center, rgba(255,255,255,0.95), rgba(56,189,248,0.45) 45%, transparent 78%)',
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

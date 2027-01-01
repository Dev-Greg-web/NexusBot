import React from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';

export interface Point2D {
  x: number;
  y: number;
}

export interface MotionPathProps {
  children: React.ReactNode;
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  p3: Point2D;
  startFrame?: number;
  durationFrames?: number;
  easing?: 'linear' | 'ease_in_out' | 'ease_out';
  autoRotate?: boolean;
  style?: React.CSSProperties;
}

function cubicBezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function cubicBezierTangent(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * (p1 - p0) + 6 * mt * t * (p2 - p1) + 3 * t * t * (p3 - p2);
}

export const MotionPath: React.FC<MotionPathProps> = ({
  children,
  p0,
  p1,
  p2,
  p3,
  startFrame = 0,
  durationFrames = 60,
  easing = 'ease_in_out',
  autoRotate = false,
  style,
}) => {
  const frame = useCurrentFrame();
  const easeFn =
    easing === 'linear'
      ? Easing.linear
      : easing === 'ease_out'
        ? Easing.out(Easing.cubic)
        : Easing.inOut(Easing.cubic);

  const t = interpolate(frame, [startFrame, startFrame + Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easeFn,
  });

  const x = cubicBezier(p0.x, p1.x, p2.x, p3.x, t);
  const y = cubicBezier(p0.y, p1.y, p2.y, p3.y, t);
  const dx = cubicBezierTangent(p0.x, p1.x, p2.x, p3.x, t);
  const dy = cubicBezierTangent(p0.y, p1.y, p2.y, p3.y, t);
  const angleDeg = autoRotate ? (Math.atan2(dy, dx) * 180) / Math.PI : 0;

  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${angleDeg.toFixed(2)}deg)`,
        willChange: 'transform',
        ...style,
      }}
    >
      {children}
    </div>
  );
};

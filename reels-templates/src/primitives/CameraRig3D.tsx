import { Easing, interpolate, spring } from 'remotion';

export type CameraRigPreset = 'orbit' | 'dolly_in' | 'tracking' | 'tilt_reveal';

export interface CameraPose3D {
  position: [number, number, number];
  lookAt: [number, number, number];
  fov: number;
}

export interface CameraRigInput {
  preset: CameraRigPreset;
  frame: number;
  fps: number;
  durationInFrames: number;
  intensity?: number;
}

export function computeCameraPose3D(input: CameraRigInput): CameraPose3D {
  const { preset, frame, fps, durationInFrames } = input;
  const intensity = Math.max(0.2, Math.min(2, input.intensity ?? 1));
  const safeDur = Math.max(2, durationInFrames);
  const progress = interpolate(frame, [0, safeDur - 1], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });
  const introSpring = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 90, mass: 0.9 },
  });

  if (preset === 'orbit') {
    const angle = (-0.55 + progress * 1.1) * intensity;
    const radius = 7.4 - progress * 0.8 * intensity;
    const y = 1.6 + Math.sin(progress * Math.PI) * 0.7 * intensity;
    return {
      position: [Math.sin(angle) * radius, y, Math.cos(angle) * radius],
      lookAt: [0, 0, 0],
      fov: 46,
    };
  }

  if (preset === 'dolly_in') {
    const z = interpolate(progress, [0, 1], [9.5, 4.9 - 0.5 * intensity]);
    const y = interpolate(introSpring, [0, 1], [1.4, 0.35]);
    return {
      position: [Math.sin(progress * Math.PI) * 0.55 * intensity, y, z],
      lookAt: [0, 0.1, 0],
      fov: interpolate(progress, [0, 1], [50, 42]),
    };
  }

  if (preset === 'tracking') {
    const x = interpolate(progress, [0, 1], [-3.2 * intensity, 3.2 * intensity]);
    return {
      position: [x, 0.85, 6.4],
      lookAt: [x * 0.25, 0, 0],
      fov: 46,
    };
  }

  // tilt_reveal
  const y = interpolate(introSpring, [0, 1], [-2.2 * intensity, 1.1]);
  const z = interpolate(progress, [0, 1], [8.2, 6.0]);
  return {
    position: [Math.sin(progress * Math.PI * 0.5) * 0.9 * intensity, y, z],
    lookAt: [0, 0.15, 0],
    fov: 45,
  };
}

import React from 'react';
import { AbsoluteFill, Sequence, useVideoConfig } from 'remotion';
import { MotionFonts } from '../motionFonts';
import { AppShowcase3DScene } from './AppShowcase3DScene';
import { KineticTitleScene } from './KineticTitleScene';
import { Map3DFlyoverScene } from './Map3DFlyoverScene';
import { ProgressRevealScene } from './ProgressRevealScene';
import { SceneTransitionWrapper } from './SceneTransitions';
import type { CinematicSceneIR, CinematicSceneIRItem, MotionTransition } from './types';

interface Props {
  ir: CinematicSceneIR;
}

function computeSceneSpans(scenes: CinematicSceneIRItem[], totalFrames: number): Array<{ from: number; duration: number }> {
  const weights = scenes.map((s) => Math.max(0.4, s.durationWeight ?? 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const spans: Array<{ from: number; duration: number }> = [];
  let cursor = 0;
  for (let i = 0; i < scenes.length; i++) {
    const isLast = i === scenes.length - 1;
    const rawDur = isLast
      ? totalFrames - cursor
      : Math.max(18, Math.round((weights[i] / totalWeight) * totalFrames));
    const duration = Math.max(12, isLast ? Math.max(12, totalFrames - cursor) : Math.min(rawDur, totalFrames - cursor - (scenes.length - 1 - i) * 12));
    spans.push({ from: cursor, duration });
    cursor += duration;
  }
  return spans;
}

export const CinematicComposition: React.FC<Props> = ({ ir }) => {
  const { durationInFrames } = useVideoConfig();
  const spans = computeSceneSpans(ir.scenes, durationInFrames);

  return (
    <AbsoluteFill style={{ backgroundColor: ir.style.bgColor }}>
      <MotionFonts />
      {ir.scenes.map((scene, idx) => {
        const span = spans[idx];
        const transitionIn: MotionTransition =
          ir.transitions.length > 0
            ? ir.transitions[idx % ir.transitions.length]
            : 'zoom_blur';

        let content: React.ReactNode;
        if (scene.type === 'map_3d_flyover') {
          content = <Map3DFlyoverScene scene={scene} style={ir.style} durationInFrames={span.duration} />;
        } else if (scene.type === 'app_showcase_3d') {
          content = <AppShowcase3DScene scene={scene} style={ir.style} durationInFrames={span.duration} />;
        } else if (scene.type === 'kinetic_title') {
          content = <KineticTitleScene scene={scene} style={ir.style} durationInFrames={span.duration} />;
        } else {
          content = <ProgressRevealScene scene={scene} style={ir.style} durationInFrames={span.duration} />;
        }

        return (
          <Sequence key={`${scene.type}-${idx}`} from={span.from} durationInFrames={span.duration}>
            <SceneTransitionWrapper
              transitionIn={transitionIn}
              durationInFrames={span.duration}
              isFirst={idx === 0}
              isLast={idx === ir.scenes.length - 1}
            >
              {content}
            </SceneTransitionWrapper>
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

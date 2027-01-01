import React from 'react';
import { AbsoluteFill, Sequence, useVideoConfig } from 'remotion';
import { MotionFonts } from '../motionFonts';
import { MaskReveal } from '../primitives/MaskReveal';
import { ParticleField } from '../primitives/ParticleField';
import { ShaderBackdrop } from '../primitives/ShaderBackdrop';
import { AppShowcase3DScene } from './AppShowcase3DScene';
import { KineticTitleScene } from './KineticTitleScene';
import { Map3DFlyoverScene } from './Map3DFlyoverScene';
import { ProgressRevealScene } from './ProgressRevealScene';
import { SceneTransitionWrapper } from './SceneTransitions';
import { ThreeStageScene } from './ThreeStageScene';
import type { CinematicSceneIR, CinematicSceneIRItem, MotionTransition } from './types';

interface Props {
  ir: CinematicSceneIR;
}

const DEFAULT_OVERLAP_FRAMES = 12;

function computeSceneSpans(
  scenes: CinematicSceneIRItem[],
  totalFrames: number,
  overlapFrames: number,
): Array<{ from: number; duration: number }> {
  const weights = scenes.map((s) => Math.max(0.4, s.durationWeight ?? 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const effectiveOverlap = scenes.length > 1 ? Math.min(15, Math.max(10, overlapFrames)) : 0;
  const spans: Array<{ from: number; duration: number }> = [];
  let cursor = 0;

  for (let i = 0; i < scenes.length; i++) {
    const isLast = i === scenes.length - 1;
    const baseDur = isLast
      ? totalFrames - cursor
      : Math.max(24, Math.round((weights[i] / totalWeight) * totalFrames));
    const safeBase = isLast
      ? Math.max(16, totalFrames - cursor)
      : Math.min(baseDur, totalFrames - cursor - (scenes.length - 1 - i) * 20);
    // Overlap outgoing scene underneath incoming scene so there are zero black gaps
    const duration = isLast ? safeBase : Math.min(totalFrames - cursor, safeBase + effectiveOverlap);
    spans.push({ from: cursor, duration });
    cursor += safeBase;
  }
  return spans;
}

export const CinematicComposition: React.FC<Props> = ({ ir }) => {
  const { durationInFrames } = useVideoConfig();
  const spans = computeSceneSpans(ir.scenes, durationInFrames, DEFAULT_OVERLAP_FRAMES);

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
        } else if (scene.type === 'three_d_scene') {
          content = <ThreeStageScene scene={scene} style={ir.style} durationInFrames={span.duration} />;
        } else if (scene.type === 'shader_backdrop') {
          content = (
            <AbsoluteFill style={{ backgroundColor: ir.style.bgColor }}>
              <ShaderBackdrop
                preset={scene.preset}
                primaryColor={ir.style.primaryColor}
                accentColor={ir.style.accentColor}
                bgColor={ir.style.bgColor}
                speed={scene.speed ?? 1}
                glowIntensity={scene.glowIntensity ?? 1}
              />
              <ParticleField count={32} seed={scene.seed ?? 77} color={ir.style.primaryColor} secondaryColor={ir.style.accentColor} />
              {scene.headline ? (
                <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '10%', textAlign: 'center', fontFamily: ir.style.fontFamily }}>
                  <MaskReveal shape="circle_iris" startFrame={4} durationFrames={22}>
                    <h2 style={{ margin: 0, fontSize: 64, fontWeight: 700, color: '#F8FAFC' }}>{scene.headline}</h2>
                  </MaskReveal>
                </AbsoluteFill>
              ) : null}
            </AbsoluteFill>
          );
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
              overlapFrames={DEFAULT_OVERLAP_FRAMES}
            >
              {content}
            </SceneTransitionWrapper>
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

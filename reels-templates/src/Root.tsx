import React from 'react';
import { Composition } from 'remotion';
import { DynamicReel, type DynamicReelProps } from './DynamicReel';

type DynamicReelCompositionProps = DynamicReelProps & Record<string, unknown>;

const defaultProps: DynamicReelCompositionProps = {
  durationSec: 6,
  style: 'minimal',
  transparentBg: true,
  words: [
    { word: 'To', start: 0.0, end: 0.4 },
    { word: 'jest', start: 0.4, end: 0.8 },
    { word: 'czysty', start: 0.8, end: 1.4 },
    { word: 'styl', start: 1.4, end: 1.9 },
    { word: 'minimal', start: 1.9, end: 2.6 },
  ],
  icons: [],
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="DynamicReel"
      component={DynamicReel as React.FC<DynamicReelCompositionProps>}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={defaultProps}
      calculateMetadata={({ props }) => {
        const durationSec = Math.max(1, Number(props.durationSec) || 6);
        return {
          durationInFrames: Math.ceil(durationSec * 30),
        };
      }}
    />
  );
};

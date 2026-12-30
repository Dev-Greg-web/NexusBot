import React from 'react';
import { staticFile } from 'remotion';

export const MotionFonts: React.FC = () => (
  <style>{`
    @font-face {
      font-family: 'SF Pro Display';
      src: url('${staticFile('fonts/SFPRODISPLAYREGULAR.OTF')}') format('opentype');
      font-weight: 400;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'SF Pro Display';
      src: url('${staticFile('fonts/SFPRODISPLAYMEDIUM.OTF')}') format('opentype');
      font-weight: 500;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'SF Pro Display';
      src: url('${staticFile('fonts/SFPRODISPLAYBOLD.OTF')}') format('opentype');
      font-weight: 700;
      font-style: normal;
      font-display: block;
    }
  `}</style>
);

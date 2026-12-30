export type MotionQualityProfile = 'preview_540p' | 'standard_1080p';
export type MotionAspect = '9:16' | '16:9' | '1:1';
export type MotionTransition = 'zoom_blur' | 'whip_pan' | 'cross_dissolve' | 'flash_cut';
export type MotionSfxType = 'whoosh' | 'pop' | 'tick' | 'click' | 'riser' | 'impact';
export type MotionStylePreset =
  | 'apple_dark'
  | 'linear_indigo'
  | 'maplibre_neon'
  | 'cyber_cyan'
  | 'warm_editorial';

export type LngLat = [number, number];

export interface Map3DFlyoverSceneIR {
  type: 'map_3d_flyover';
  durationWeight?: number;
  from: LngLat;
  to: LngLat;
  routeCoords?: LngLat[];
  label: string;
  subtitle?: string;
  zoom: number;
  pitch: number;
  bearing: number;
  pinDrop: boolean;
}

export interface MockCardIR {
  title: string;
  metric?: string;
  badge?: string;
  description?: string;
}

export interface AppShowcase3DSceneIR {
  type: 'app_showcase_3d';
  durationWeight?: number;
  headline: string;
  subheadline?: string;
  searchText?: string;
  mockCards: MockCardIR[];
  accentColor?: string;
  cameraTilt: {
    rotateX: number;
    rotateY: number;
  };
  zoomTarget?: number;
}

export interface KineticTitleSceneIR {
  type: 'kinetic_title';
  durationWeight?: number;
  headline: string;
  words?: string[];
  kicker?: string;
  emphasisWord?: string;
  backgroundStyle: 'aurora' | 'mesh' | 'radial_glow';
}

export interface ProgressRevealSceneIR {
  type: 'progress_reveal';
  durationWeight?: number;
  label: string;
  fromPct: number;
  toPct: number;
  doneText: string;
  brandText?: string;
}

export type CinematicSceneIRItem =
  | Map3DFlyoverSceneIR
  | AppShowcase3DSceneIR
  | KineticTitleSceneIR
  | ProgressRevealSceneIR;

export interface CinematicStyleIR {
  preset: MotionStylePreset;
  primaryColor: string;
  accentColor: string;
  bgColor: string;
  fontFamily: string;
}

export interface CinematicSceneIR {
  project: {
    title: string;
    durationSec: number;
    fps: 30 | 60;
    aspect: MotionAspect;
    profile: MotionQualityProfile;
  };
  style: CinematicStyleIR;
  scenes: CinematicSceneIRItem[];
  transitions: MotionTransition[];
  sfx: Array<{ timeSec: number; type: MotionSfxType; volume: number }>;
}

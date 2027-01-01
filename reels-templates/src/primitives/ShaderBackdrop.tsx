import React, { useEffect, useMemo, useRef } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import * as THREE from 'three';

export type ShaderPreset = 'aurora_nebula' | 'neon_grid' | 'liquid_gradient' | 'film_grain_glow';

export interface ShaderBackdropProps {
  preset?: ShaderPreset;
  primaryColor?: string;
  accentColor?: string;
  bgColor?: string;
  speed?: number;
  glowIntensity?: number;
  style?: React.CSSProperties;
}

const VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec2 vUv;
  uniform float uTime;
  uniform vec2 uResolution;
  uniform vec3 uPrimary;
  uniform vec3 uAccent;
  uniform vec3 uBg;
  uniform float uGlow;
  uniform float uPreset;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 uv = vUv;
    vec2 p = (uv - 0.5) * vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
    vec3 col = uBg;

    if (uPreset < 0.5) {
      // aurora_nebula
      float n1 = fbm(p * 2.4 + vec2(uTime * 0.12, -uTime * 0.08));
      float n2 = fbm(p * 3.1 - vec2(uTime * 0.09, uTime * 0.14) + n1 * 0.8);
      float ribbon = smoothstep(0.28, 0.88, n2) * smoothstep(1.2, 0.1, length(p * vec2(0.9, 1.2)));
      col += mix(uPrimary, uAccent, smoothstep(0.2, 0.8, n1)) * ribbon * uGlow * 0.95;
    } else if (uPreset < 1.5) {
      // neon_grid
      vec2 gp = p;
      gp.y += 0.42;
      float depth = max(0.08, 0.65 - gp.y);
      vec2 gridUv = vec2(gp.x / depth, 1.0 / depth + uTime * 0.8);
      vec2 gv = abs(fract(gridUv * 1.4 - 0.5) - 0.5) / max(fwidth(gridUv * 1.4), vec2(0.015));
      float line = 1.0 - min(min(gv.x, gv.y), 1.0);
      float horizon = smoothstep(0.35, -0.25, p.y);
      col += mix(uPrimary, uAccent, uv.x) * line * horizon * uGlow * 0.75;
      col += uPrimary * exp(-abs(p.y + 0.08) * 14.0) * 0.45 * uGlow;
    } else if (uPreset < 2.5) {
      // liquid_gradient
      vec2 q = p + 0.35 * vec2(sin(p.y * 2.5 + uTime * 0.6), cos(p.x * 2.2 - uTime * 0.5));
      float m = fbm(q * 2.0 + uTime * 0.18);
      col = mix(uBg, uPrimary, smoothstep(0.25, 0.75, m));
      col = mix(col, uAccent, smoothstep(0.45, 0.92, sin(q.x * 3.0 + q.y * 2.0 + uTime) * 0.5 + 0.5) * 0.7);
      col *= (0.8 + 0.25 * uGlow);
    } else {
      // film_grain_glow
      float radial = exp(-dot(p, p) * 2.4);
      float grain = (hash(uv * uResolution + fract(uTime * 17.0)) - 0.5) * 0.09;
      col += mix(uPrimary, uAccent, uv.y) * radial * uGlow * 0.85;
      col += vec3(grain);
    }

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

function presetToIndex(preset: ShaderPreset): number {
  if (preset === 'neon_grid') return 1;
  if (preset === 'liquid_gradient') return 2;
  if (preset === 'film_grain_glow') return 3;
  return 0;
}

export const ShaderBackdrop: React.FC<ShaderBackdropProps> = ({
  preset = 'aurora_nebula',
  primaryColor = '#38BDF8',
  accentColor = '#A78BFA',
  bgColor = '#060811',
  speed = 1,
  glowIntensity = 1,
  style,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.OrthographicCamera;
    material: THREE.ShaderMaterial;
    geometry: THREE.PlaneGeometry;
  } | null>(null);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(width, height) },
      uPrimary: { value: new THREE.Color(primaryColor) },
      uAccent: { value: new THREE.Color(accentColor) },
      uBg: { value: new THREE.Color(bgColor) },
      uGlow: { value: glowIntensity },
      uPreset: { value: presetToIndex(preset) },
    }),
    // Recreate uniforms only on mount; updated each frame below
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    try {
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const geometry = new THREE.PlaneGeometry(2, 2);
      const material = new THREE.ShaderMaterial({ vertexShader: VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER, uniforms });
      const mesh = new THREE.Mesh(geometry, material);
      scene.add(mesh);
      stateRef.current = { renderer, scene, camera, material, geometry };
    } catch {
      stateRef.current = null;
    }

    return () => {
      const st = stateRef.current;
      if (!st) return;
      st.geometry.dispose();
      st.material.dispose();
      st.renderer.dispose();
      stateRef.current = null;
    };
  }, [height, uniforms, width]);

  useEffect(() => {
    const st = stateRef.current;
    if (!st) return;
    st.material.uniforms.uTime.value = (frame / Math.max(1, fps)) * speed;
    st.material.uniforms.uResolution.value.set(width, height);
    st.material.uniforms.uPrimary.value.set(primaryColor);
    st.material.uniforms.uAccent.value.set(accentColor);
    st.material.uniforms.uBg.value.set(bgColor);
    st.material.uniforms.uGlow.value = glowIntensity;
    st.material.uniforms.uPreset.value = presetToIndex(preset);
    st.renderer.render(st.scene, st.camera);
  }, [accentColor, bgColor, fps, frame, glowIntensity, height, preset, primaryColor, speed, width]);

  const fallbackGradient = `radial-gradient(circle at 30% 25%, ${primaryColor}55, transparent 55%), radial-gradient(circle at 75% 70%, ${accentColor}44, transparent 55%), ${bgColor}`;

  return (
    <AbsoluteFill style={{ background: fallbackGradient, ...style }}>
      <canvas ref={canvasRef} width={width} height={height} style={{ width: '100%', height: '100%', display: 'block' }} />
    </AbsoluteFill>
  );
};

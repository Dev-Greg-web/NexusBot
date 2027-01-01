import React, { useEffect, useRef } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { computeCameraPose3D } from '../primitives/CameraRig3D';
import { MaskReveal } from '../primitives/MaskReveal';
import { ParticleField } from '../primitives/ParticleField';
import { ShaderBackdrop } from '../primitives/ShaderBackdrop';
import type { CinematicStyleIR, ThreeDSceneIR } from './types';

interface Props {
  scene: ThreeDSceneIR;
  style: CinematicStyleIR;
  durationInFrames: number;
}

interface StageHandles {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  group: THREE.Group;
  rings: THREE.Mesh[];
  disposables: Array<{ dispose: () => void }>;
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m?.dispose?.());
    } else if (mat && typeof mat.dispose === 'function') {
      mat.dispose();
    }
  });
}

export const ThreeStageScene: React.FC<Props> = ({ scene: irScene, style, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const handlesRef = useRef<StageHandles | null>(null);

  const primary = style.primaryColor || '#38BDF8';
  const accent = style.accentColor || '#A78BFA';
  const bg = style.bgColor || '#060811';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const disposables: Array<{ dispose: () => void }> = [];
    let disposed = false;

    try {
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      renderer.setClearColor(0x000000, 0);

      const threeScene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(46, width / Math.max(1, height), 0.1, 100);

      const ambient = new THREE.AmbientLight(0xffffff, 0.55);
      const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
      dirLight.position.set(5, 7, 6);
      const keyPoint = new THREE.PointLight(primary, 3.2, 24);
      keyPoint.position.set(-4, 2.5, 4);
      const rimPoint = new THREE.PointLight(accent, 2.8, 22);
      rimPoint.position.set(4.5, -2.0, -3.5);
      threeScene.add(ambient, dirLight, keyPoint, rimPoint);

      const group = new THREE.Group();
      threeScene.add(group);
      const rings: THREE.Mesh[] = [];

      const glassMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(primary),
        metalness: 0.15,
        roughness: 0.18,
        transmission: 0.45,
        transparent: true,
        opacity: 0.78,
        clearcoat: 0.9,
      });
      const accentMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(accent),
        emissive: new THREE.Color(accent),
        emissiveIntensity: 0.35,
        metalness: 0.7,
        roughness: 0.25,
      });
      const wireMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(primary), wireframe: true, transparent: true, opacity: 0.42 });
      disposables.push(glassMat, accentMat, wireMat);

      const preset = irScene.stagePreset ?? 'glass_monoliths';
      if (preset === 'orbital_rings') {
        const coreGeo = new THREE.IcosahedronGeometry(1.15, 2);
        const ringGeo1 = new THREE.TorusGeometry(2.3, 0.08, 16, 80);
        const ringGeo2 = new THREE.TorusGeometry(3.0, 0.05, 16, 96);
        disposables.push(coreGeo, ringGeo1, ringGeo2);
        group.add(new THREE.Mesh(coreGeo, glassMat));
        const r1 = new THREE.Mesh(ringGeo1, accentMat);
        r1.rotation.x = 1.05;
        const r2 = new THREE.Mesh(ringGeo2, wireMat);
        r2.rotation.y = 0.75;
        rings.push(r1, r2);
        group.add(r1, r2);
      } else if (preset === 'cyber_prism') {
        const prismGeo = new THREE.OctahedronGeometry(1.65, 0);
        const cageGeo = new THREE.OctahedronGeometry(2.35, 0);
        const baseGeo = new THREE.TorusGeometry(2.9, 0.04, 12, 64);
        disposables.push(prismGeo, cageGeo, baseGeo);
        group.add(new THREE.Mesh(prismGeo, glassMat));
        const cage = new THREE.Mesh(cageGeo, wireMat);
        const base = new THREE.Mesh(baseGeo, accentMat);
        base.rotation.x = Math.PI / 2;
        base.position.y = -1.6;
        rings.push(cage, base);
        group.add(cage, base);
      } else {
        // glass_monoliths
        const slabGeo = new THREE.BoxGeometry(1.8, 2.7, 0.22);
        const sideGeo = new THREE.BoxGeometry(1.1, 1.9, 0.16);
        const orbGeo = new THREE.SphereGeometry(0.45, 28, 28);
        disposables.push(slabGeo, sideGeo, orbGeo);
        const centerSlab = new THREE.Mesh(slabGeo, glassMat);
        const leftSlab = new THREE.Mesh(sideGeo, accentMat);
        leftSlab.position.set(-2.0, -0.3, -0.9);
        leftSlab.rotation.y = 0.42;
        const rightSlab = new THREE.Mesh(sideGeo, glassMat);
        rightSlab.position.set(2.05, 0.35, -0.7);
        rightSlab.rotation.y = -0.38;
        const orb = new THREE.Mesh(orbGeo, accentMat);
        orb.position.set(0.95, 1.55, 0.7);
        rings.push(leftSlab, rightSlab, orb);
        group.add(centerSlab, leftSlab, rightSlab, orb);
      }

      if (irScene.modelAssetPath && /^(\/|https?:\/\/|data:)/.test(irScene.modelAssetPath) && !irScene.modelAssetPath.includes('..')) {
        const loader = new GLTFLoader();
        loader.load(
          irScene.modelAssetPath,
          (gltf) => {
            if (disposed) {
              disposeObjectTree(gltf.scene);
              return;
            }
            group.add(gltf.scene);
          },
          undefined,
          () => {
            // Keep procedural fallback if optional GLB fails to load
          },
        );
      }

      handlesRef.current = { renderer, scene: threeScene, camera, group, rings, disposables };
    } catch {
      handlesRef.current = null;
    }

    return () => {
      disposed = true;
      const h = handlesRef.current;
      if (!h) return;
      disposeObjectTree(h.scene);
      h.disposables.forEach((d) => d.dispose());
      h.renderer.dispose();
      handlesRef.current = null;
    };
  }, [accent, height, irScene.modelAssetPath, irScene.stagePreset, primary, width]);

  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    const pose = computeCameraPose3D({
      preset: irScene.cameraPreset ?? 'orbit',
      frame,
      fps,
      durationInFrames,
      intensity: irScene.cameraIntensity ?? 1,
    });
    h.camera.fov = pose.fov;
    h.camera.updateProjectionMatrix();
    h.camera.position.set(...pose.position);
    h.camera.lookAt(...pose.lookAt);

    const t = frame / Math.max(1, fps);
    h.group.rotation.y = t * 0.28;
    h.group.position.y = Math.sin(t * 1.4) * 0.14;
    h.rings.forEach((r, idx) => {
      r.rotation.z = t * (0.32 + idx * 0.15) * (idx % 2 === 0 ? 1 : -1);
      r.rotation.x += 0;
    });
    h.renderer.render(h.scene, h.camera);
  }, [durationInFrames, fps, frame, irScene.cameraIntensity, irScene.cameraPreset]);

  const subtitleOpacity = interpolate(frame, [10, 26], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  return (
    <AbsoluteFill style={{ backgroundColor: bg, overflow: 'hidden' }}>
      <ShaderBackdrop
        preset={irScene.backdropPreset ?? 'aurora_nebula'}
        primaryColor={primary}
        accentColor={accent}
        bgColor={bg}
        glowIntensity={0.8}
      />
      <ParticleField
        count={irScene.particleCount ?? 42}
        seed={irScene.seed ?? 2027}
        color={primary}
        secondaryColor={accent}
      />
      <canvas ref={canvasRef} width={width} height={height} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      {irScene.headline ? (
        <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingBottom: '12%', pointerEvents: 'none' }}>
          <div style={{ maxWidth: '84%', textAlign: 'center', fontFamily: style.fontFamily }}>
            <MaskReveal shape="wipe_up" startFrame={6} durationFrames={22}>
              <h2 style={{ margin: 0, fontSize: Math.round(Math.min(width, height) * 0.068), fontWeight: 700, color: '#F8FAFC', letterSpacing: '-0.025em', textShadow: '0 8px 32px rgba(0,0,0,0.65)' }}>
                {irScene.headline}
              </h2>
            </MaskReveal>
            {irScene.subheadline ? (
              <p style={{ margin: '12px 0 0', fontSize: Math.round(Math.min(width, height) * 0.028), color: '#CBD5E1', opacity: subtitleOpacity }}>
                {irScene.subheadline}
              </p>
            ) : null}
          </div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

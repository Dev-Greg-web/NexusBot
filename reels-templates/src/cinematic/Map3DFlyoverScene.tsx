import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import * as maplibregl from 'maplibre-gl';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { Map3DFallbackGrid } from './Map3DFallbackGrid';
import type { CinematicStyleIR, LngLat, Map3DFlyoverSceneIR } from './types';

const CARTO_DARK_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

interface Props {
  scene: Map3DFlyoverSceneIR;
  style: CinematicStyleIR;
  durationInFrames: number;
}

function interpolateLngLat(a: LngLat, b: LngLat, t: number): LngLat {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function buildRoutePath(scene: Map3DFlyoverSceneIR): LngLat[] {
  if (scene.routeCoords && scene.routeCoords.length >= 2) return scene.routeCoords;
  const [x1, y1] = scene.from;
  const [x2, y2] = scene.to;
  const midLng = (x1 + x2) / 2 + (y2 - y1) * 0.14;
  const midLat = (y1 + y2) / 2 - (x2 - x1) * 0.14;
  return [scene.from, [midLng, midLat], scene.to];
}

export const Map3DFlyoverScene: React.FC<Props> = ({ scene, style, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [useFallback, setUseFallback] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const initHandleRef = useRef<number | null>(null);

  const routeCoords = useMemo(() => buildRoutePath(scene), [scene]);
  const progress = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });

  const currentCenter = interpolateLngLat(scene.from, scene.to, progress);
  const currentZoom = interpolate(progress, [0, 0.75, 1], [Math.max(8, scene.zoom - 1.6), scene.zoom, scene.zoom + 0.35]);
  const currentPitch = interpolate(progress, [0, 0.5, 1], [Math.max(15, scene.pitch - 22), scene.pitch, Math.min(72, scene.pitch + 4)]);
  const currentBearing = interpolate(progress, [0, 1], [scene.bearing - 28, scene.bearing + 14]);
  const routeReveal = interpolate(progress, [0.06, 0.72], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || useFallback) return;
    let disposed = false;
    const handle = delayRender('maplibre-init', { timeoutInMilliseconds: 3500 });
    initHandleRef.current = handle;

    const finish = (fallback: boolean) => {
      if (disposed) return;
      if (fallback) setUseFallback(true);
      else setMapReady(true);
      if (initHandleRef.current !== null) {
        continueRender(initHandleRef.current);
        initHandleRef.current = null;
      }
    };

    const failTimer = window.setTimeout(() => finish(true), 2400);

    try {
      const map = new maplibregl.Map({
        container: el,
        style: CARTO_DARK_STYLE,
        center: scene.from,
        zoom: Math.max(8, scene.zoom - 1.6),
        pitch: Math.max(15, scene.pitch - 22),
        bearing: scene.bearing - 28,
        interactive: false,
        attributionControl: false,
        fadeDuration: 0,
      });
      mapRef.current = map;

      map.on('error', () => {
        window.clearTimeout(failTimer);
        finish(true);
      });
      map.once('load', () => {
        if (disposed) return;
        window.clearTimeout(failTimer);
        try {
          map.addSource('nexus-route', {
            type: 'geojson',
            data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: routeCoords } },
          });
          map.addLayer({
            id: 'nexus-route-glow',
            type: 'line',
            source: 'nexus-route',
            paint: { 'line-color': style.primaryColor, 'line-width': 12, 'line-opacity': 0.35, 'line-blur': 6 },
          });
          map.addLayer({
            id: 'nexus-route-core',
            type: 'line',
            source: 'nexus-route',
            paint: { 'line-color': '#ffffff', 'line-width': 3.5, 'line-opacity': 0.95 },
          });
        } catch {
          // Keep base map even if route layer fails
        }
        finish(false);
      });
    } catch {
      window.clearTimeout(failTimer);
      finish(true);
    }

    return () => {
      disposed = true;
      window.clearTimeout(failTimer);
      if (initHandleRef.current !== null) {
        continueRender(initHandleRef.current);
        initHandleRef.current = null;
      }
      try { mapRef.current?.remove(); } catch { /* ignore */ }
      mapRef.current = null;
    };
  }, [routeCoords, scene.bearing, scene.from, scene.pitch, scene.zoom, style.primaryColor, useFallback]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || useFallback) return;
    const renderHandle = delayRender(`maplibre-frame-${frame}`, { timeoutInMilliseconds: 2500 });
    const safety = window.setTimeout(() => continueRender(renderHandle), 1200);
    map.jumpTo({ center: currentCenter, zoom: currentZoom, pitch: currentPitch, bearing: currentBearing });
    map.once('idle', () => {
      window.clearTimeout(safety);
      continueRender(renderHandle);
    });
    return () => {
      window.clearTimeout(safety);
      continueRender(renderHandle);
    };
  }, [currentBearing, currentCenter, currentPitch, currentZoom, frame, mapReady, useFallback]);

  const pinSpring = scene.pinDrop
    ? spring({ frame: Math.max(0, frame - Math.round(durationInFrames * 0.48)), fps, config: { damping: 12, stiffness: 170 } })
    : 0;
  const labelSpring = spring({ frame: Math.max(0, frame - Math.round(durationInFrames * 0.14)), fps, config: { damping: 16, stiffness: 120 } });
  const pulse = (frame % 48) / 48;
  const isPortrait = height > width;
  const padX = Math.round(width * 0.08);

  return (
    <AbsoluteFill style={{ background: style.bgColor, overflow: 'hidden', fontFamily: `'${style.fontFamily}', system-ui, sans-serif` }}>
      {!useFallback && <div ref={mapContainerRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />}

      {useFallback && (
        <Map3DFallbackGrid
          style={style}
          progress={progress}
          currentPitch={currentPitch}
          currentBearing={currentBearing}
        />
      )}

      {/* Glowing animated route overlay */}
      <svg viewBox={`0 0 ${width} ${height}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
        <defs>
          <filter id="nx-neon-glow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="8" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <linearGradient id="nx-route-grad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={style.accentColor} />
            <stop offset="55%" stopColor={style.primaryColor} />
            <stop offset="100%" stopColor="#ffffff" />
          </linearGradient>
        </defs>
        <path
          d={`M ${width * 0.16} ${height * 0.72} C ${width * 0.32} ${height * 0.56}, ${width * 0.62} ${height * 0.62}, ${width * 0.52} ${height * 0.44}`}
          fill="none"
          stroke="url(#nx-route-grad)"
          strokeWidth={isPortrait ? 8 : 6}
          strokeLinecap="round"
          strokeDasharray="1600"
          strokeDashoffset={Math.round(1600 * (1 - routeReveal))}
          filter="url(#nx-neon-glow)"
          opacity={0.92}
        />
      </svg>

      {/* Atmospheric vignette */}
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(4,6,14,0.68) 0%, transparent 28%, transparent 66%, rgba(4,6,14,0.82) 100%)', pointerEvents: 'none' }} />

      {/* Dropping pin with pulsing halo */}
      {scene.pinDrop && pinSpring > 0.02 && (
        <div
          style={{
            position: 'absolute',
            left: '52%',
            top: '44%',
            transform: `translate(-50%, -100%) translateY(${interpolate(pinSpring, [0, 1], [-120, 0]).toFixed(1)}px) scale(${pinSpring.toFixed(3)})`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
          }}
        >
          <div
            style={{
              width: isPortrait ? 34 : 28,
              height: isPortrait ? 34 : 28,
              borderRadius: '999px',
              background: style.primaryColor,
              border: '3px solid #ffffff',
              boxShadow: `0 0 32px ${style.primaryColor}`,
            }}
          />
          <div style={{ width: 4, height: 22, background: 'linear-gradient(180deg, #fff, transparent)' }} />
          <div
            style={{
              position: 'absolute',
              bottom: -10,
              width: 24 + pulse * 86,
              height: 10 + pulse * 30,
              borderRadius: '50%',
              border: `2px solid ${style.primaryColor}`,
              opacity: 1 - pulse,
            }}
          />
        </div>
      )}

      {/* Place label glass pill */}
      <div
        style={{
          position: 'absolute',
          left: padX,
          right: padX,
          bottom: Math.round(height * 0.1),
          transform: `translateY(${interpolate(labelSpring, [0, 1], [34, 0]).toFixed(1)}px)`,
          opacity: labelSpring,
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            flexDirection: 'column',
            gap: 8,
            maxWidth: '100%',
            padding: isPortrait ? '22px 28px' : '18px 26px',
            borderRadius: 24,
            background: 'rgba(10, 14, 26, 0.72)',
            border: `1px solid ${style.primaryColor}55`,
            backdropFilter: 'blur(18px)',
            boxShadow: `0 18px 55px rgba(0,0,0,0.52), 0 0 36px ${style.primaryColor}22`,
          }}
        >
          <span style={{ fontSize: isPortrait ? 18 : 14, fontWeight: 600, letterSpacing: '0.16em', textTransform: 'uppercase', color: style.primaryColor }}>
            {`${currentCenter[1].toFixed(4)}° N · ${currentCenter[0].toFixed(4)}° E`}
          </span>
          <span style={{ fontSize: isPortrait ? 52 : 42, fontWeight: 700, lineHeight: 1.05, color: '#F8FAFC', letterSpacing: '-0.025em' }}>
            {scene.label}
          </span>
          {scene.subtitle && (
            <span style={{ fontSize: isPortrait ? 24 : 20, fontWeight: 400, color: 'rgba(226,232,240,0.84)' }}>
              {scene.subtitle}
            </span>
          )}
        </div>
      </div>
    </AbsoluteFill>
  );
};

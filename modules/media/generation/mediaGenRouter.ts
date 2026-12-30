import type { DatabaseSync } from 'node:sqlite';
import { connectorManager } from '../../connectors/connectorManager.ts';
import type { ImageGenRequest, MediaGenResult, VideoGenRequest } from './mediaGenTypes.ts';

export async function generateImageCascade(
  db: DatabaseSync,
  req: ImageGenRequest,
): Promise<MediaGenResult> {
  // Layer 1: google_flow_mcp ($0 Nano Banana 3 via MCP connector)
  const flowRes = await connectorManager.callConnectorTool(
    db,
    'mcp_google-flow_flow_generate_image',
    { prompt: req.prompt, aspectRatio: req.aspectRatio ?? '16:9' },
  );
  if (flowRes.ok) {
    return { ok: true, provider: 'google_flow_mcp' };
  }

  // Layer 2: ComfyUI availability probe (local fallback)
  const comfyUrl = process.env.NEXUS_COMFYUI_URL?.trim() || 'http://127.0.0.1:8188';
  try {
    const ping = await fetch(`${comfyUrl}/system_stats`, { signal: AbortSignal.timeout(1500) });
    if (ping.ok) {
      return { ok: true, provider: 'comfyui' };
    }
  } catch {
    // ComfyUI offline
  }

  return {
    ok: false,
    error: `No image provider available. google-flow: ${flowRes.error}; ComfyUI (${comfyUrl}) unreachable.`,
  };
}

export async function generateVideoCascade(
  db: DatabaseSync,
  req: VideoGenRequest,
): Promise<MediaGenResult> {
  if (req.confirmedCost !== true) {
    return {
      ok: false,
      error: 'Video generation consumes Flow credits. Explicit confirmedCost: true is required.',
    };
  }

  const flowRes = await connectorManager.callConnectorTool(
    db,
    'mcp_google-flow_flow_generate_video',
    {
      prompt: req.prompt,
      durationSec: req.durationSec ?? 5,
      aspectRatio: req.aspectRatio ?? '9:16',
      recover: Boolean(req.recover),
    },
  );
  if (flowRes.ok) {
    return { ok: true, provider: 'google_flow_mcp' };
  }

  return {
    ok: false,
    error: `Video generation failed: ${flowRes.error}`,
  };
}

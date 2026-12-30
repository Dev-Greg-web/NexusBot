import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { generateGoogleFlowImage, generateGoogleFlowVideo } from '../../integrations/google-flow/googleFlowService.ts';
import { ComfyUiClient } from './comfyuiClient.ts';
import { loadComfyWorkflow } from './comfyuiWorkflows.ts';
import { verifyMediaOutput, type VerifiedMediaResult } from './mediaOutputVerifier.ts';

export interface UnifiedMediaRequest {
  prompt: string;
  outPath: string;
  kind: 'image' | 'video';
  aspectRatio?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  negativePrompt?: string;
  forceProvider?: 'google_flow' | 'comfyui';
  signal?: AbortSignal;
}

export interface UnifiedMediaResult {
  ok: boolean;
  providerUsed?: 'google_flow' | 'comfyui';
  fallbackTriggered: boolean;
  fallbackReason?: string;
  outputPath?: string;
  verified: boolean;
  probeMeta?: VerifiedMediaResult;
  error?: string;
}

export interface MediaRouterDeps {
  flowImage?: typeof generateGoogleFlowImage;
  flowVideo?: typeof generateGoogleFlowVideo;
  comfyClient?: Pick<ComfyUiClient, 'getSystemStats' | 'queuePrompt' | 'waitForOutput' | 'downloadView'>;
  verify?: typeof verifyMediaOutput;
}

export async function routeMediaGeneration(
  req: UnifiedMediaRequest,
  deps?: MediaRouterDeps,
): Promise<UnifiedMediaResult> {
  killSwitch.assertAuthorized();
  if (req.signal?.aborted) {
    return { ok: false, fallbackTriggered: false, verified: false, error: 'Aborted' };
  }

  const verify = deps?.verify ?? verifyMediaOutput;
  const comfy = deps?.comfyClient ?? new ComfyUiClient();
  let fallbackReason: string | undefined;

  if (req.forceProvider !== 'comfyui') {
    const flowFn = req.kind === 'image' ? (deps?.flowImage ?? generateGoogleFlowImage) : (deps?.flowVideo ?? generateGoogleFlowVideo);
    const flowRes = await flowFn({
      prompt: req.prompt,
      outPath: req.outPath,
      aspectRatio: req.aspectRatio,
      durationSec: req.durationSec,
      signal: req.signal,
    });
    if (flowRes.ok) {
      const check = verify(req.outPath, req.kind);
      if (check.verified) {
        return {
          ok: true,
          providerUsed: 'google_flow',
          fallbackTriggered: false,
          outputPath: req.outPath,
          verified: true,
          probeMeta: check,
        };
      }
      fallbackReason = `Google Flow output verification failed: ${check.error}`;
    } else {
      fallbackReason = `${flowRes.errorKind}: ${flowRes.error}`;
    }

    if (req.forceProvider === 'google_flow') {
      return { ok: false, fallbackTriggered: false, verified: false, error: fallbackReason };
    }
  }

  // Fallback to local ComfyUI
  const stats = await comfy.getSystemStats();
  if (!stats.reachable) {
    return {
      ok: false,
      fallbackTriggered: req.forceProvider !== 'comfyui',
      fallbackReason,
      verified: false,
      error: `ComfyUI unavailable${fallbackReason ? ` (after ${fallbackReason})` : ''}: ${stats.error ?? 'offline'}`,
    };
  }

  try {
    const workflow = loadComfyWorkflow(req.kind, {
      prompt: req.prompt,
      negativePrompt: req.negativePrompt,
      width: req.width,
      height: req.height,
    });
    const { promptId } = await comfy.queuePrompt(workflow, req.signal);
    const files = await comfy.waitForOutput(promptId, { signal: req.signal });
    const bytes = await comfy.downloadView(files[0], req.signal);
    mkdirSync(path.dirname(req.outPath), { recursive: true });
    writeFileSync(req.outPath, bytes);
    const check = verify(req.outPath, req.kind);
    return {
      ok: check.verified,
      providerUsed: 'comfyui',
      fallbackTriggered: req.forceProvider !== 'comfyui',
      fallbackReason,
      outputPath: req.outPath,
      verified: check.verified,
      probeMeta: check,
      error: check.verified ? undefined : check.error,
    };
  } catch (err) {
    return {
      ok: false,
      fallbackTriggered: req.forceProvider !== 'comfyui',
      fallbackReason,
      verified: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

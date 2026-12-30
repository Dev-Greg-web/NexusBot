import { googleFlowMcpClient } from './googleFlowMcpClient.ts';

export type GoogleFlowErrorKind = 'auth' | 'captcha' | 'quota' | 'timeout' | 'unavailable' | 'unknown';

export function classifyGoogleFlowError(message?: string): GoogleFlowErrorKind {
  const m = (message ?? '').toLowerCase();
  if (/captcha|verify you are human|turnstile|recaptcha/.test(m)) return 'captcha';
  if (/auth|login|sign.?in|cookie|session|unauthori/.test(m)) return 'auth';
  if (/quota|limit|credit|rate.?limit|429/.test(m)) return 'quota';
  if (/timeout|timed out|abort/.test(m)) return 'timeout';
  if (/not configured|not installed|enoent|unreachable/.test(m)) return 'unavailable';
  return 'unknown';
}

export async function generateGoogleFlowImage(args: {
  prompt: string;
  outPath: string;
  aspectRatio?: string;
  model?: string;
  resolution?: string;
  signal?: AbortSignal;
}) {
  const res = await googleFlowMcpClient.callTool(
    'flow_generate_image',
    {
      prompt: args.prompt,
      out_path: args.outPath,
      aspect: args.aspectRatio ?? '16:9',
      model: args.model ?? 'Nano Banana 3',
      resolution: args.resolution ?? '1K',
    },
    { timeoutMs: 120_000, signal: args.signal },
  );
  return res.ok
    ? { ok: true as const, outputPath: args.outPath, raw: res.content }
    : { ok: false as const, errorKind: classifyGoogleFlowError(res.error), error: res.error ?? 'Google Flow error' };
}

export async function generateGoogleFlowVideo(args: {
  prompt: string;
  outPath: string;
  durationSec?: number;
  aspectRatio?: string;
  recover?: boolean;
  signal?: AbortSignal;
}) {
  const res = await googleFlowMcpClient.callTool(
    'flow_generate_video',
    {
      prompt: args.prompt,
      out_path: args.outPath,
      duration: args.durationSec ?? 6,
      aspect: args.aspectRatio ?? '9:16',
      recover: Boolean(args.recover),
    },
    { timeoutMs: 240_000, signal: args.signal },
  );
  return res.ok
    ? { ok: true as const, outputPath: args.outPath, raw: res.content }
    : { ok: false as const, errorKind: classifyGoogleFlowError(res.error), error: res.error ?? 'Google Flow error' };
}

export function getGoogleFlowStatus() {
  return googleFlowMcpClient.getConfigStatus();
}

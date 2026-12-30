export type MediaGenProvider = 'google_flow_mcp' | 'openrouter' | 'comfyui';

export interface ImageGenRequest {
  prompt: string;
  aspectRatio?: string;
  provider?: MediaGenProvider;
  filename?: string;
}

export interface VideoGenRequest {
  prompt: string;
  durationSec?: number;
  aspectRatio?: string;
  provider?: MediaGenProvider;
  confirmedCost?: boolean;
  recover?: boolean;
  filename?: string;
}

export interface MediaGenResult {
  ok: boolean;
  provider?: MediaGenProvider;
  mediaAssetId?: string;
  outputPath?: string;
  error?: string;
}

export interface BrollSuggestion {
  id: string;
  startSec: number;
  endSec: number;
  reason: string;
  suggestedPrompt: string;
  status: 'suggested' | 'approved' | 'skipped';
  videoAssetId?: string;
}

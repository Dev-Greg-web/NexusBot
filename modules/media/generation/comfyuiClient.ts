import { resolveComfyUiUrl } from '../../integrations/mcp/mcpConfig.ts';

export interface ComfyUiSystemStats {
  reachable: boolean;
  url: string;
  vramFreeBytes?: number;
  error?: string;
}

export interface ComfyUiOutputFile {
  filename: string;
  subfolder: string;
  type: string;
}

export class ComfyUiClient {
  private readonly baseUrl: string;

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl ?? resolveComfyUiUrl()).replace(/\/+$/, '');
  }

  get url(): string {
    return this.baseUrl;
  }

  async getSystemStats(timeoutMs = 2000): Promise<ComfyUiSystemStats> {
    try {
      const res = await fetch(`${this.baseUrl}/system_stats`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return { reachable: false, url: this.baseUrl, error: `HTTP ${res.status}` };
      const data = (await res.json()) as { devices?: Array<{ vram_free?: number }> };
      return {
        reachable: true,
        url: this.baseUrl,
        vramFreeBytes: data.devices?.[0]?.vram_free,
      };
    } catch (err) {
      return { reachable: false, url: this.baseUrl, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async queuePrompt(workflow: Record<string, unknown>, signal?: AbortSignal): Promise<{ promptId: string }> {
    const res = await fetch(`${this.baseUrl}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: workflow }),
      signal,
    });
    if (!res.ok) {
      throw new Error(`ComfyUI /prompt failed with HTTP ${res.status}`);
    }
    const data = (await res.json()) as { prompt_id?: string };
    if (!data.prompt_id) throw new Error('ComfyUI did not return prompt_id');
    return { promptId: data.prompt_id };
  }

  async waitForOutput(
    promptId: string,
    opts?: { timeoutMs?: number; pollMs?: number; signal?: AbortSignal },
  ): Promise<ComfyUiOutputFile[]> {
    const timeoutMs = opts?.timeoutMs ?? 180_000;
    const pollMs = opts?.pollMs ?? 1500;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (opts?.signal?.aborted) throw new Error('ComfyUI wait aborted');
      const res = await fetch(`${this.baseUrl}/history/${encodeURIComponent(promptId)}`, { signal: opts?.signal });
      if (res.ok) {
        const data = (await res.json()) as Record<string, { outputs?: Record<string, { images?: ComfyUiOutputFile[] }> }>;
        const entry = data[promptId];
        if (entry?.outputs) {
          const files: ComfyUiOutputFile[] = [];
          for (const nodeOut of Object.values(entry.outputs)) {
            if (Array.isArray(nodeOut.images)) files.push(...nodeOut.images);
          }
          if (files.length > 0) return files;
        }
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(`ComfyUI prompt ${promptId} timed out after ${timeoutMs}ms`);
  }

  async downloadView(file: ComfyUiOutputFile, signal?: AbortSignal): Promise<Buffer> {
    const params = new URLSearchParams({
      filename: file.filename,
      subfolder: file.subfolder ?? '',
      type: file.type ?? 'output',
    });
    const res = await fetch(`${this.baseUrl}/view?${params.toString()}`, { signal });
    if (!res.ok) throw new Error(`ComfyUI /view failed with HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}

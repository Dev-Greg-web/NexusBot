import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../../media/vault/mediaVaultRepo.ts';
import { resolveVideoProjectsDir } from '../../motion-studio/projectStore.ts';
import type { GeminiStudioConfig } from './geminiStudioTypes.ts';

export interface GeneratePromptbookResult {
  ok: boolean;
  pdfPath?: string; // kept for interface compatibility (points to .md file)
  mdPath?: string;
  markdown?: string;
  sizeBytes?: number;
  mediaAssetId?: string;
  previewUrl?: string;
  downloadUrl?: string;
  error?: string;
}

export function buildPromptbookMarkdown(params: {
  projectId: string;
  config: GeminiStudioConfig;
  sceneConcept?: string;
  musicPrompt?: string;
  voiceoverScript?: string;
  socialCaptions?: { youtube?: string; tiktok?: string; instagram?: string };
}): string {
  const dayLabel = params.config.source === 'plan_90' && params.config.day ? `Day ${params.config.day}` : 'Custom';
  const raw = params.sceneConcept?.trim() || '';
  const hasStructuredBlocks = /###\s*Prompt\s+do\s+Lyria\s*3\.5|###\s*YouTube\s+Shorts/i.test(raw);
  if (hasStructuredBlocks) {
    return `# Promptbook ${dayLabel} — ${params.config.topic}\n\n> Projekt: \`${params.projectId}\` | Format: \`${params.config.aspect}\` | Czas: \`${params.config.durationSec}s\` | CTA: \`${params.config.cta}\`\n\n${raw}\n`;
  }

  const parts = [
    `# Promptbook ${dayLabel} — ${params.config.topic}`,
    '',
    `> Projekt: \`${params.projectId}\` | Format: \`${params.config.aspect}\` | Czas: \`${params.config.durationSec}s\` | CTA: \`${params.config.cta}\``,
    '',
    '## Scenariusz (5 scen)',
    raw || params.config.topic,
    '',
    '### Prompt do Lyria 3.5',
    '```plaintext',
    params.musicPrompt?.trim() || '—',
    '```',
  ];
  if (params.config.voiceover && params.voiceoverScript?.trim()) {
    parts.push('', '### Voiceover Script', '```plaintext', params.voiceoverScript.trim(), '```');
  }
  parts.push(
    '', '### YouTube Shorts', '```plaintext', params.socialCaptions?.youtube?.trim() || '—', '```',
    '', '### TikTok', '```plaintext', params.socialCaptions?.tiktok?.trim() || '—', '```',
    '', '### Instagram Reels', '```plaintext', params.socialCaptions?.instagram?.trim() || '—', '```', '',
  );
  return parts.join('\n');
}

export async function saveGeminiPromptbookMarkdown(params: {
  projectId: string;
  config: GeminiStudioConfig;
  sceneConcept?: string;
  musicPrompt?: string;
  voiceoverScript?: string;
  socialCaptions?: { youtube?: string; tiktok?: string; instagram?: string };
  approvedDirs: string[];
  projectsBaseDir?: string;
}): Promise<GeneratePromptbookResult> {
  try {
    const rootDir = resolveVideoProjectsDir({ baseDir: params.projectsBaseDir });
    const projectDir = validateApprovedPath(path.join(rootDir, params.projectId), [rootDir]);
    fs.mkdirSync(projectDir, { recursive: true });

    const dayPart = params.config.source === 'plan_90' && params.config.day ? `Day${params.config.day}` : 'Custom';
    const fileName = `Promptbook_${dayPart}.md`;
    const outputPath = validateApprovedPath(path.join(projectDir, fileName), [rootDir]);
    const markdown = buildPromptbookMarkdown(params);

    fs.writeFileSync(outputPath, markdown, 'utf8');
    const bytes = Buffer.from(markdown, 'utf8');
    if (bytes.byteLength <= 0) {
      return { ok: false, error: 'Promptbook.md jest pusty.' };
    }

    const storage = createDefaultStorageAdapter();
    const safeName = `${sanitizeFilename(params.projectId).slice(0, 32)}_${fileName}`;
    const relativePath = path.posix.join(getMediaSubdir('document'), `${randomUUID().slice(0, 8)}_${safeName}`);
    await storage.put(relativePath, bytes, 'text/markdown; charset=utf-8');
    const asset = new MediaVaultRepository(getDatabase()).create({
      kind: 'document',
      filename: safeName,
      mimeType: 'text/markdown; charset=utf-8',
      sizeBytes: bytes.byteLength,
      relativePath,
      storageProvider: storage.provider,
      prompt: `Promptbook: ${params.config.topic}`,
      provider: 'gemini-web-pro',
    });
    return {
      ok: true,
      mdPath: outputPath,
      pdfPath: outputPath,
      markdown,
      sizeBytes: bytes.byteLength,
      mediaAssetId: asset.id,
      previewUrl: `/api/media/${asset.id}/preview`,
      downloadUrl: `/api/media/${asset.id}/download`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export const generateGeminiPromptbookPdf = saveGeminiPromptbookMarkdown;

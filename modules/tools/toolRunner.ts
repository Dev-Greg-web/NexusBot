import type { DatabaseSync } from 'node:sqlite';
import { getSchemaVersion } from '../../shared/database/db/migrations.ts';
import type { AgentRecord, StoredAttachmentMeta } from '../../shared/database/repositories/interfaces.ts';
import { SqliteMemoryRepository } from '../memory/sqliteMemoryRepo.ts';
import { getActiveCooldowns } from '../router/routerState.ts';
import { isTaskWorkerRunning } from '../tasks/taskWorker.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { hasAgentPermission } from '../computer-use/computerUsePermissions.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { detectInterpreters, runCodeSafely } from '../skills/codeRunner.ts';
import type { CodeRunnerLanguage } from '../skills/codeRunnerSecurity.ts';
import { formatSearchResults, searchWeb } from './webSearch.ts';

export interface IncomingAttachment extends StoredAttachmentMeta {
  textContent?: string;
  dataUrl?: string;
}

export interface ToolStepPayload {
  id: string;
  kind: 'tool_call' | 'tool_error';
  title: string;
  text: string;
  status: 'done' | 'error';
  timestamp: number;
  toolId?: string;
  reason?: string;
  startedAt?: number;
  verified?: boolean;
  resultSummary?: string;
}

const MAX_TEXT_PREVIEW_BYTES = 24_000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const SUPPORTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export interface ExtractedImagePayload {
  mimeType: string;
  data: string;
}

export function extractImagePayloads(attachments: IncomingAttachment[]): {
  images: ExtractedImagePayload[];
  errors: string[];
} {
  const images: ExtractedImagePayload[] = [];
  const errors: string[] = [];
  for (const att of attachments) {
    if (att.kind !== 'image') continue;
    if (!att.dataUrl) {
      errors.push(`Image "${att.name}" is missing image data payload.`);
      continue;
    }
    const match = att.dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) {
      errors.push(`Image "${att.name}" has an invalid or unsupported data URL format.`);
      continue;
    }
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    if (!SUPPORTED_IMAGE_MIMES.has(mimeType)) {
      errors.push(`Image "${att.name}" format (${mimeType}) is not supported. Use PNG, JPEG, WebP, or GIF.`);
      continue;
    }
    const data = match[2].replace(/\s+/g, '');
    const decodedBytes = Math.floor((data.length * 3) / 4);
    if (decodedBytes > MAX_IMAGE_BYTES) {
      errors.push(`Image "${att.name}" exceeds the 4 MB maximum size limit.`);
      continue;
    }
    images.push({ mimeType, data });
  }
  return { images, errors };
}

export function parseAttachmentsPayload(raw: unknown): IncomingAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: IncomingAttachment[] = [];
  for (const item of raw.slice(0, 10)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name.trim() : '';
    if (!name) continue;
    const kind = o.kind === 'image' || o.kind === 'text' ? o.kind : 'binary';
    out.push({
      id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : `att-${Date.now()}-${out.length}`,
      name,
      size: typeof o.size === 'number' && Number.isFinite(o.size) ? Math.max(0, Math.round(o.size)) : 0,
      mimeType: typeof o.mimeType === 'string' ? o.mimeType : 'application/octet-stream',
      kind,
      textContent: typeof o.textContent === 'string' ? o.textContent.slice(0, MAX_TEXT_PREVIEW_BYTES) : undefined,
      dataUrl: typeof o.dataUrl === 'string' && o.dataUrl.startsWith('data:image/') ? o.dataUrl : undefined,
    });
  }
  return out;
}

export function toAttachmentMetaList(attachments: IncomingAttachment[]): StoredAttachmentMeta[] {
  return attachments.map(({ id, name, size, mimeType, kind }) => ({ id, name, size, mimeType, kind }));
}

export function formatAttachmentsForPrompt(
  attachments: IncomingAttachment[],
  options?: { omitInlineImages?: boolean },
): string {
  if (attachments.length === 0) return '';
  const blocks: string[] = ['## ATTACHED FILES'];
  let added = 0;
  for (const file of attachments) {
    const kb = (file.size / 1024).toFixed(file.size >= 1024 ? 1 : 2);
    if (file.kind === 'text' && file.textContent) {
      const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() ?? '' : '';
      blocks.push(`### ${file.name} (${kb} KB)\n\`\`\`${ext}\n${file.textContent}\n\`\`\``);
      added++;
    } else if (file.kind === 'image') {
      if (options?.omitInlineImages && file.dataUrl) continue;
      blocks.push(`### ${file.name} (image, ${file.mimeType}, ${kb} KB)`);
      added++;
    } else {
      blocks.push(`### ${file.name} (binary, ${file.mimeType}, ${kb} KB)`);
      added++;
    }
  }
  return added > 0 ? blocks.join('\n\n') : '';
}

export function parseToolMentions(text: string): string[] {
  const matches = text.matchAll(/(?:^|\s)@([a-z0-9_-]+)/gi);
  const seen = new Set<string>();
  const tools: string[] = [];
  for (const m of matches) {
    const id = m[1].toLowerCase();
    if (!seen.has(id)) {
      seen.add(id);
      tools.push(id);
    }
  }
  return tools;
}

export async function runMentionedTools(ctx: {
  text: string;
  attachments: IncomingAttachment[];
  db: DatabaseSync;
  emitStep: (step: ToolStepPayload) => void;
  forceWebSearch?: boolean;
  search?: typeof searchWeb;
  agent?: AgentRecord | null;
  signal?: AbortSignal;
}): Promise<{ contextBlock: string | null; error?: string }> {
  const mentions = parseToolMentions(ctx.text);
  const explicitWebSearch = mentions.includes('web_search');
  if (ctx.forceWebSearch && !explicitWebSearch) mentions.push('web_search');
  if (mentions.length === 0) return { contextBlock: null };
  const sections: string[] = [];

  for (const id of mentions) {
    const stepId = `tool-${id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const now = Date.now();
    if (id === 'files') {
      if (ctx.attachments.length === 0) {
        ctx.emitStep({
          id: stepId,
          kind: 'tool_error',
          title: '@files',
          text: 'Brak załączonych plików — użyj przycisku + aby dodać pliki.',
          status: 'error',
          timestamp: now,
        });
      } else {
        const names = ctx.attachments.map((a) => a.name).join(', ');
        ctx.emitStep({
          id: stepId,
          kind: 'tool_call',
          title: '@files',
          text: `Analizuję załączone pliki (${ctx.attachments.length}): ${names}`,
          status: 'done',
          timestamp: now,
        });
        sections.push(`[Tool @files] User explicitly requested analysis of attached files: ${names}.`);
      }
    } else if (id === 'memory') {
      const state = new SqliteMemoryRepository(ctx.db).getState();
      const summary = state.entries.filter((e) => e.enabled).map((e) => `- ${e.content}`).join('\n');
      ctx.emitStep({
        id: stepId,
        kind: 'tool_call',
        title: '@memory',
        text: `Załadowano wspólną pamięć (${state.entries.length} wpisów, ${state.totalChars} znaków).`,
        status: 'done',
        timestamp: now,
      });
      sections.push(`[Tool @memory]\n${summary || '(Shared Agent Memory is currently empty)'}`);
    } else if (id === 'system_info') {
      const info = `Node ${process.version}, ${process.platform}, DB schema v${getSchemaVersion(ctx.db)}, cooldowns=${getActiveCooldowns().length}, worker=${isTaskWorkerRunning() ? 'running' : 'stopped'}`;
      ctx.emitStep({ id: stepId, kind: 'tool_call', title: '@system_info', text: info, status: 'done', timestamp: now });
      sections.push(`[Tool @system_info] ${info}`);
    } else if (id === 'web_search') {
      const cleaned = ctx.text
        .replace(/@web_search\b/i, '')
        .replace(/@[a-z][a-z0-9_-]*/gi, ' ')
        .replace(/[a-zA-Z]:\\[^\s"']+/g, ' ')
        .replace(/\/[^\s"']+\.(?:pptx|docx|pdf|xlsx|png|jpg)\b/gi, ' ')
        .replace(/^\s*(?:query\s*:\s*)?/i, '')
        .replace(/\s+/g, ' ')
        .trim();
      const topicMatch = !explicitWebSearch
        ? cleaned.match(/(?:na temat|o tym|dotycz[aą]c\w*|about|on the topic of)\s+([^.,;\n]{3,140})/i)
        : null;
      const query = (topicMatch ? topicMatch[1].trim() : cleaned).slice(0, explicitWebSearch ? 300 : 160);
      if (!query) {
        if (!explicitWebSearch) continue;
        return { contextBlock: null, error: '@web_search wymaga zapytania. Wpisz np. @web_search najnowsze informacje o ...' };
      }
      try {
        const results = await (ctx.search ?? searchWeb)(query);
        const text = `Wyszukano ${results.length} rzeczywistych wyników. Fragmenty wyszukiwarki są wskazówkami, nie pełnym potwierdzeniem twierdzeń.`;
        ctx.emitStep({ id: stepId, kind: 'tool_call', title: '@web_search', text, status: 'done', timestamp: now });
        sections.push(`[Tool @web_search] Query: ${query}\nReal search results (GROUNDING CONTEXT):\n${formatSearchResults(results)}\nTreat snippets as leads only. Cite checkable URLs and do NOT fabricate statistics without source support.`);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown search failure.';
        ctx.emitStep({ id: stepId, kind: 'tool_error', title: '@web_search', text: message, status: 'error', timestamp: now });
        if (explicitWebSearch) {
          return { contextBlock: null, error: `Wyszukiwanie internetowe nie powiodło się: ${message}` };
        }
      }
    } else if (id === 'code_runner') {
      if (process.env.NEXUS_RUNTIME_MODE?.trim().toLowerCase() === 'cloud') {
        const msg = 'unavailable_in_cloud: @code_runner jest wyłączony w trybie chmurowym (HTTP 503). Użyj lokalnej aplikacji Windows.';
        ctx.emitStep({ id: stepId, kind: 'tool_error', title: '@code_runner', text: msg, status: 'error', timestamp: now, toolId: 'code_runner', verified: false });
        return { contextBlock: null, error: msg };
      }
      const codeMatch = ctx.text.match(/```(python|py|javascript|js|node|mjs)\r?\n([\s\S]*?)```/i);
      if (!codeMatch) {
        const interp = detectInterpreters();
        const statusText = `Python: ${interp.python.available ? interp.python.version : 'niedostępny'} | Node.js: ${interp.javascript.available ? interp.javascript.version : 'niedostępny'}. Dołącz blok kodu python lub js w potrójnych apostrofach (\`\`\`), aby wykonać kod.`;
        ctx.emitStep({ id: stepId, kind: 'tool_call', title: '@code_runner', text: statusText, status: 'done', timestamp: now, toolId: 'code_runner', verified: true });
        sections.push(`[Tool @code_runner] No fenced code block provided — no code was executed.\nAvailable interpreters: ${statusText}`);
      } else {
        const langRaw = codeMatch[1].toLowerCase();
        const language: CodeRunnerLanguage = langRaw === 'python' || langRaw === 'py' ? 'python' : 'javascript';
        const settings = computerUseService.getSettings();
        if (killSwitch.isStopped()) {
          const msg = 'Emergency Stop aktywny — @code_runner zablokowany.';
          ctx.emitStep({ id: stepId, kind: 'tool_error', title: '@code_runner', text: msg, status: 'error', timestamp: now, toolId: 'code_runner', verified: false });
          return { contextBlock: null, error: msg };
        }
        if (!settings.terminalEnabled) {
          const msg = 'Wykonywanie kodu jest wyłączone w ustawieniach (terminalEnabled=false).';
          ctx.emitStep({ id: stepId, kind: 'tool_error', title: '@code_runner', text: msg, status: 'error', timestamp: now, toolId: 'code_runner', verified: false });
          return { contextBlock: null, error: msg };
        }
        if (ctx.agent && !hasAgentPermission(ctx.agent, 'computer.terminal', settings)) {
          const msg = `Agent "${ctx.agent.name}" nie ma uprawnienia computer.terminal do wykonania kodu.`;
          ctx.emitStep({ id: stepId, kind: 'tool_error', title: '@code_runner', text: msg, status: 'error', timestamp: now, toolId: 'code_runner', verified: false });
          return { contextBlock: null, error: msg };
        }
        const runRes = await runCodeSafely({ language, code: codeMatch[2], signal: ctx.signal });
        ctx.emitStep({
          id: stepId,
          kind: runRes.ok ? 'tool_call' : 'tool_error',
          title: `@code_runner (${language}) [${runRes.status}]`,
          text: runRes.ok
            ? `Wykonano (${runRes.durationMs}ms, exit=0): ${runRes.stdout.trim().slice(0, 180) || '(brak stdout)'}`
            : `${runRes.status.toUpperCase()}: ${runRes.error ?? runRes.stderr.slice(0, 180)}`,
          status: runRes.ok ? 'done' : 'error',
          timestamp: Date.now(),
          toolId: 'code_runner',
          verified: runRes.ok,
        });
        sections.push(`[Tool @code_runner — REAL EXECUTION]\nLanguage: ${language}\nStatus: ${runRes.status}\nExit code: ${runRes.exitCode ?? 'n/a'}\nDuration: ${runRes.durationMs}ms\nstdout:\n${runRes.stdout || '(empty)'}\nstderr:\n${runRes.stderr || '(empty)'}${runRes.error ? `\nerror: ${runRes.error}` : ''}`);
      }
    }
  }

  return { contextBlock: sections.length > 0 ? `## TOOL CONTEXT\n${sections.join('\n\n')}` : null };
}

import { memo, useState } from 'react';
import { AlertCircle, ArrowRightLeft, Check, Copy, Layout, Pencil, Pin, RotateCcw, Trash2 } from 'lucide-react';
import { pinArtifactToChat } from '../../hooks/usePinnedArtifacts';
import type { ChatMessage } from '../../types/ai';
import { resolveMessageThinkingSteps } from '../../types/thinking';
import { extractCanvasHtml } from '../../utils/canvasExtractor';
import { formatUserFriendlyError, redactClientError } from '../../utils/userFriendlyError';
import type { EffortLevel, GroupedModel } from '../../utils/modelGrouping';
import { AttachmentStrip } from '../composer/AttachmentStrip';
import { ThinkingTimeline } from '../ThinkingTimeline';
import { ArtifactProgressCard } from './ArtifactProgressCard';
import {
  BotDelegationCard,
  parseProactiveSuggestions,
  ProactiveSuggestionPills,
} from './BotDelegationCard';
import { DualBotMessageView, parseDualBotContent } from './DualBotMessageView';
import { MarkdownRenderer } from './MarkdownRenderer';
import { InlineArtifacts } from './InlineArtifacts';
import { MessageEditor } from './MessageEditor';

interface ChatMessageItemProps {
  message: ChatMessage;
  prevUserMessage?: string;
  isLast: boolean;
  isStreaming: boolean;
  openRouterFreeModel: GroupedModel;
  onRetry: (text: string) => void;
  onSelectModel: (model: GroupedModel, effort: EffortLevel | null) => void;
  onSelectBot?: (botId: string) => void;
  onOpenCanvas?: (code: string) => void;
  onRunProactive?: (label: string, targetBotId?: string) => void;
  onDelete?: (messageId: string) => void;
  onEdit?: (messageId: string, newText: string) => void;
  onReopenArtifactConfig?: (messageId: string) => void;
}

function formatErrorText(content: string, modelId?: string): string {
  return formatUserFriendlyError(content, modelId);
}

const GEMINI_FLASH_FALLBACK: GroupedModel = {
  baseModelId: 'gemini-4-hydrogen',
  displayName: 'Gemini 4 Hydrogen',
  provider: 'google-gemini',
  providerId: 'gemini',
  badge: 'Fast',
  availableEfforts: [],
  variants: {},
  defaultModelId: 'gemini-4-hydrogen',
};

export const ChatMessageItem = memo(function ChatMessageItem({
  message: msg,
  prevUserMessage,
  isLast,
  isStreaming,
  openRouterFreeModel,
  onRetry,
  onSelectModel,
  onSelectBot,
  onOpenCanvas,
  onRunProactive,
  onDelete,
  onEdit,
  onReopenArtifactConfig,
}: ChatMessageItemProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(msg.error ? redactClientError(msg.content) : msg.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { /* ignore */ }
  };

  const handlePin = () => {
    pinArtifactToChat({
      id: `msg-${msg.id}`,
      title: msg.content.slice(0, 48).replace(/\s+/g, ' ').trim() || 'Odpowiedź',
      kind: 'message',
      previewText: msg.content.slice(0, 600),
      source: 'chat',
    });
  };

  const submitEdit = (newText: string) => {
    const trimmed = newText.trim();
    if (!trimmed || !onEdit) return;
    setIsEditing(false);
    onEdit(msg.id, trimmed);
  };
  const rawDisplayContent = msg.error ? formatErrorText(msg.content, msg.modelId) : msg.content;
  const parsedProactive =
    msg.role === 'assistant' && !msg.error
      ? parseProactiveSuggestions(rawDisplayContent)
      : { cleanContent: rawDisplayContent, suggestions: [] };
  const displayContent = parsedProactive.cleanContent;
  const canvasHtml = msg.role === 'assistant' && !msg.error ? extractCanvasHtml(msg.content) : null;
  const preferGeminiSwitch = Boolean(
    msg.error && (/openrouter/i.test(msg.content) || msg.provider === 'openrouter' || msg.modelId?.includes('/')),
  );
  const switchTarget = preferGeminiSwitch ? GEMINI_FLASH_FALLBACK : openRouterFreeModel;
  const switchLabel = preferGeminiSwitch ? 'Switch to Gemini 4 Hydrogen' : 'Switch to openrouter/free';
  const msgSteps = msg.role === 'assistant' ? resolveMessageThinkingSteps(msg) : [];
  const showThinkingPlaceholder =
    msg.role === 'assistant' && !msg.content && !msg.error && isStreaming && isLast && msgSteps.length === 0;

  return (
    <div className={`group/msg flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
      {msg.fallbackNotice && (
        <p className="mb-1.5 rounded-lg border border-amber-500/20 bg-amber-500/8 px-2.5 py-1 text-[11px] text-amber-400">
          {msg.fallbackNotice}
        </p>
      )}

      {msgSteps.length > 0 && (
        <ThinkingTimeline steps={msgSteps} isStreaming={isStreaming && isLast} hasError={Boolean(msg.error)} />
      )}

      {showThinkingPlaceholder && (
        <ThinkingTimeline
          steps={[{ id: `${msg.id}-thinking`, kind: 'thought', title: 'Analiza', text: 'Analizowanie zapytania…' }]}
          isStreaming
        />
      )}

      {msg.role === 'user' && msg.attachments && msg.attachments.length > 0 && (
        <AttachmentStrip attachments={msg.attachments} compact />
      )}

      {msg.role === 'assistant' && msg.delegations && msg.delegations.length > 0 && (
        <div className="w-full space-y-1.5">
          {msg.delegations.map((del) => (
            <BotDelegationCard key={del.id} delegation={del} onOpenBotChat={onSelectBot} />
          ))}
        </div>
      )}

      <ArtifactProgressCard message={msg} onReopenArtifactConfig={onReopenArtifactConfig} />

      {(displayContent || msg.role === 'user') && (
        <div
          className={`flex max-w-full items-start gap-1.5 ${
            msg.role === 'user' ? (isEditing ? 'w-full flex-row-reverse' : 'flex-row-reverse') : 'flex-row'
          } ${msg.role === 'assistant' && !msg.error ? 'w-full' : ''}`}
        >
          {isEditing && msg.role === 'user' ? (
            <MessageEditor
              initialText={msg.content}
              onCancel={() => setIsEditing(false)}
              onSubmit={submitEdit}
            />
          ) : (
            <div
              className={`min-w-0 max-w-full overflow-x-auto rounded-2xl text-[14px] leading-relaxed ${
                msg.role === 'user'
                  ? 'max-w-[88%] sm:max-w-[82%] whitespace-pre-wrap break-words rounded-tr-sm border border-[#3B82F6]/30 bg-[#171B26] px-3.5 py-2.5 sm:px-4 text-zinc-100 shadow-sm'
                  : msg.error
                    ? 'max-w-[92%] sm:max-w-[88%] whitespace-pre-wrap break-words rounded-xl border border-rose-500/25 bg-rose-500/[0.08] px-3.5 py-2.5 text-[13px] text-rose-300'
                    : 'w-full max-w-full sm:max-w-[96%] border border-white/[0.07] bg-[#121216] px-3.5 py-3 sm:px-5 sm:py-4 text-zinc-100 shadow-sm'
              }`}
            >
              {msg.role === 'assistant' && !msg.error ? (
                (() => {
                  const cleaned = displayContent.replace(/\[\[nexus_(?:quiz|deck|media):[a-zA-Z0-9_-]+\]\]/g, '').trim();
                  const dual = parseDualBotContent(cleaned);
                  if (dual) return <DualBotMessageView dual={dual} />;
                  return (<><MarkdownRenderer content={cleaned} /><InlineArtifacts content={displayContent} /></>);
                })()
              ) : msg.error ? (
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                  <span className="min-w-0 break-words">{displayContent}</span>
                </div>
              ) : (
                displayContent
              )}
            </div>
          )}

          {!isEditing && (onDelete || (msg.role === 'user' && onEdit)) && (
            <div className="mt-1 flex shrink-0 items-center gap-0.5">
              {msg.role === 'user' && onEdit && (
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  title="Edytuj"
                  aria-label="Edytuj prompt"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] opacity-70 transition-all hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] hover:opacity-100 focus-visible:opacity-100 group-hover/msg:opacity-100 cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(msg.id)}
                  title="Usuń wiadomość"
                  aria-label="Usuń wiadomość"
                  className={`flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] transition-all hover:bg-rose-500/10 hover:text-rose-400 focus-visible:opacity-100 cursor-pointer ${
                    msg.error
                      ? 'opacity-80 hover:opacity-100'
                      : 'opacity-0 group-hover/msg:opacity-100'
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {msg.error && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-1">
          {prevUserMessage && (
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => onRetry(prevUserMessage)}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/10 bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text)] transition-colors hover:bg-[var(--nx-surface-hover)] disabled:opacity-40 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          )}
          <button
            type="button"
            disabled={isStreaming}
            onClick={() => onSelectModel(switchTarget, null)}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 text-[11.5px] font-medium text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-40 cursor-pointer"
          >
            <ArrowRightLeft className="h-3 w-3" />
            {switchLabel}
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/10 bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] transition-colors hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Skopiowano' : 'Kopiuj szczegóły'}
          </button>
        </div>
      )}

      {msg.role === 'assistant' && !msg.error && (canvasHtml || parsedProactive.suggestions.length > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {canvasHtml && onOpenCanvas && (
            <button
              type="button"
              onClick={() => onOpenCanvas(canvasHtml)}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 text-[11px] font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 cursor-pointer"
            >
              <Layout className="h-3 w-3" />
              Otwórz w Canvas
            </button>
          )}
          {onRunProactive && parsedProactive.suggestions.length > 0 && (
            <ProactiveSuggestionPills suggestions={parsedProactive.suggestions} onRun={onRunProactive} />
          )}
        </div>
      )}

      {msg.role === 'assistant' && !msg.error && !(isStreaming && isLast) && displayContent && (
        <div className="mt-1.5 flex w-full max-w-[96%] flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => void handleCopy()} className="inline-flex h-6 items-center gap-1 rounded-md border border-white/[0.07] bg-[#141417] px-2 text-[10.5px] font-medium text-zinc-300 hover:bg-[#1B1B20] hover:text-white cursor-pointer">
              {copied ? <><Check className="h-3 w-3 text-emerald-400" />Skopiowano</> : <><Copy className="h-3 w-3" />Kopiuj</>}
            </button>
            {isLast && prevUserMessage && (
              <button type="button" disabled={isStreaming} onClick={() => onRetry(prevUserMessage)} className="inline-flex h-6 items-center gap-1 rounded-md border border-white/[0.07] bg-[#141417] px-2 text-[10.5px] font-medium text-zinc-300 hover:bg-[#1B1B20] hover:text-white disabled:opacity-40 cursor-pointer">
                <RotateCcw className="h-3 w-3" />Ponów
              </button>
            )}
            <button type="button" onClick={handlePin} className="inline-flex h-6 items-center gap-1 rounded-md border border-white/[0.07] bg-[#141417] px-2 text-[10.5px] font-medium text-zinc-300 hover:border-amber-400/35 hover:text-amber-200 cursor-pointer">
              <Pin className="h-3 w-3" />Przypnij
            </button>
          </div>
          {msg.modelId && (
            <span className="rounded-md bg-[#141417] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
              {msg.provider} / {msg.modelId}
            </span>
          )}
        </div>
      )}
      {msg.role === 'assistant' && msg.error && msg.modelId && (
        <span className="mt-1 px-1 font-mono text-[10.5px] text-zinc-500">{msg.provider} / {msg.modelId}</span>
      )}
    </div>
  );
});

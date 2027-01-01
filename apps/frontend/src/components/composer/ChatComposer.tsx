import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, ChevronDown, ChevronUp, Loader2, Mic, Plus, Square } from 'lucide-react';
import { BUILTIN_SKILLS } from '../../constants/skills';
import { BUILTIN_TOOLS } from '../../constants/tools';
import { formatPinnedArtifactsContext, usePinnedArtifacts } from '../../hooks/usePinnedArtifacts';
import type { ChatAttachment } from '../../types/ai';
import type { Bot } from '../../types/bot';
import { readFilesAsAttachments } from '../../utils/attachments';
import type { EffortLevel, GroupedModel } from '../../utils/modelGrouping';
import { ModelSelector } from '../ModelSelector';
import { AttachmentStrip } from './AttachmentStrip';
import { CommandAutocomplete, type AutocompleteItem } from './CommandAutocomplete';
import { ComposerChipsBar, type ResponseTone } from './ComposerChipsBar';
import { buildComposerContextPrefix } from './composerPromptBuilder';
import { PinnedArtifactsBar } from './PinnedArtifactsBar';
import { PlusMenu } from './PlusMenu';
import { ArtifactGeneratorModal } from './ArtifactGeneratorModal';
import { MotionStudioModal } from '../motion/MotionStudioModal';
import { MotionStudioProgressBar } from '../motion/MotionStudioProgressBar';
import { useMotionStudioJob } from '../../hooks/useMotionStudioJob';
import { ScheduleTaskPopover } from './ScheduleTaskPopover';
import { ContextMeter } from './ContextMeter';
import { useWhisperDictation } from './useWhisperDictation';

interface ChatComposerProps {
  botId: string;
  botName: string;
  bots?: Bot[];
  defaultWorkspaceDir?: string | null;
  isStreaming: boolean;
  canvasMode: boolean;
  onToggleCanvasMode: () => void;
  selectedModelId: string | null;
  selectedEffort: EffortLevel | null;
  onSelectModel: (model: GroupedModel, effort: EffortLevel | null) => void;
  onSendMessage: (message: string, attachments?: ChatAttachment[], options?: { canvasMode?: boolean; temporary?: boolean; secondBot?: Bot | null }) => void;
  onStopGeneration?: () => void;
  contextMeter?: { estimatedTokens: number; contextWindow: number; autoCompactEnabled: boolean; isCompacting: boolean; warning?: string | null; onCompactNow: () => void; onNewChat?: () => void };
}

interface ActiveTrigger { trigger: '@' | '/'; start: number; end: number; query: string; }

const BASE_MIN_H = 76;
const BASE_MAX_H = 220;
const EXPANDED_MIN_H = 280;

function detectTrigger(text: string, caret: number): ActiveTrigger | null {
  const match = text.slice(0, caret).match(/(?:^|\s)([@/])([a-z0-9_-]*)$/i);
  if (!match) return null;
  const trigger = match[1] as '@' | '/';
  const query = match[2] ?? '';
  return { trigger, start: caret - query.length - 1, end: caret, query };
}

function extractTokens(text: string): { tools: string[]; skills: string[] } {
  const toolIds = new Set(BUILTIN_TOOLS.map((t) => t.id.toLowerCase()));
  const skillIds = new Set(BUILTIN_SKILLS.map((s) => s.id.toLowerCase()));
  const tools = new Set<string>();
  const skills = new Set<string>();
  for (const m of text.matchAll(/(?:^|\s)@([a-z0-9_-]+)/gi)) if (toolIds.has(m[1].toLowerCase())) tools.add(m[1].toLowerCase());
  for (const m of text.matchAll(/(?:^|\s)\/([a-z0-9_-]+)/gi)) if (skillIds.has(m[1].toLowerCase())) skills.add(m[1].toLowerCase());
  return { tools: [...tools], skills: [...skills] };
}

export function ChatComposer({
  botId, botName, bots = [], defaultWorkspaceDir = null, isStreaming, canvasMode,
  onToggleCanvasMode, selectedModelId, selectedEffort, onSelectModel, onSendMessage, onStopGeneration, contextMeter,
}: ChatComposerProps) {
  const [draft, setDraft] = useState('');
  const [isExpanded, setIsExpanded] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [triggerState, setTriggerState] = useState<ActiveTrigger | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [plusOpen, setPlusOpen] = useState(false);
  const [deepResearch, setDeepResearch] = useState(false);
  const [planFirst, setPlanFirst] = useState(false);
  const [factCheck, setFactCheck] = useState(false);
  const [tone, setTone] = useState<ResponseTone>('default');
  const [clipboardText, setClipboardText] = useState<string | null>(null);
  const [workingDir, setWorkingDir] = useState<string | null>(null);
  const [secondBot, setSecondBot] = useState<{ id: string; name: string } | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [artifactOpen, setArtifactOpen] = useState(false);
  const [motionOpen, setMotionOpen] = useState(false);
  const [bgArtifactStatus, setBgArtifactStatus] = useState<{ detail: string } | null>(null);
  const motion = useMotionStudioJob();
  const [notice, setNotice] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const plusWrapRef = useRef<HTMLDivElement>(null);
  const { items: pinnedArtifacts, unpin: unpinArtifact } = usePinnedArtifacts();

  const onTranscript = useCallback((text: string) => {
    setDraft((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
    textareaRef.current?.focus();
  }, []);
  const mic = useWhisperDictation(onTranscript);

  useEffect(() => {
    setDraft(''); setAttachments([]); setTriggerState(null); setSelectedIndex(0); setPlusOpen(false); setScheduleOpen(false);
  }, [botId]);

  useEffect(() => {
    if (!plusOpen) return;
    const onDown = (e: MouseEvent) => { if (plusWrapRef.current && !plusWrapRef.current.contains(e.target as Node)) setPlusOpen(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [plusOpen]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxPx = isExpanded ? Math.max(EXPANDED_MIN_H, Math.round(window.innerHeight * 0.55)) : BASE_MAX_H;
    el.style.height = `${Math.min(maxPx, Math.max(isExpanded ? EXPANDED_MIN_H : BASE_MIN_H, el.scrollHeight))}px`;
  }, [draft, isExpanded]);

  const items = useMemo<AutocompleteItem[]>(() => {
    if (!triggerState) return [];
    const source: AutocompleteItem[] = triggerState.trigger === '@' ? BUILTIN_TOOLS.filter((t) => t.enabled) : BUILTIN_SKILLS.filter((s) => s.enabled);
    const q = triggerState.query.trim().toLowerCase();
    return q ? source.filter((item) => item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)) : source;
  }, [triggerState]);

  const activeTokens = useMemo(() => extractTokens(draft), [draft]);
  const syncTrigger = (value: string, caret: number) => { setTriggerState(detectTrigger(value, caret)); setSelectedIndex(0); };

  const applySelection = (item: AutocompleteItem) => {
    if (!triggerState) return;
    const token = `${triggerState.trigger}${item.name} `;
    const nextCaret = triggerState.start + token.length;
    setDraft(`${draft.slice(0, triggerState.start)}${token}${draft.slice(triggerState.end)}`);
    setTriggerState(null); setSelectedIndex(0);
    window.requestAnimationFrame(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(nextCaret, nextCaret); });
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) setClipboardText(text.trim());
    } catch {
      setNotice('Brak dostępu do schowka.');
    }
    setPlusOpen(false);
  };

  const submit = () => {
    if (isStreaming) return;
    const text = draft.trim();
    if (!text && attachments.length === 0) return;
    const baseText = text || `Przeanalizuj załączone pliki (${attachments.map((a) => a.name).join(', ')}).`;
    const prefix = [formatPinnedArtifactsContext(pinnedArtifacts), buildComposerContextPrefix({ deepResearch, planFirst, factCheck, tone, clipboardText, workingDir })].filter(Boolean).join('\n\n');
    const finalText = prefix ? `${prefix}\n\n${baseText}` : baseText;
    const secondBotObj = secondBot ? bots.find((b) => b.id === secondBot.id) ?? null : null;
    setDraft(''); setAttachments([]); setTriggerState(null); setPlusOpen(false); setIsExpanded(false); setClipboardText(null);
    onSendMessage(finalText, attachments.length > 0 ? attachments : undefined, (canvasMode || secondBotObj) ? { canvasMode: canvasMode || undefined, secondBot: secondBotObj } : undefined);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (triggerState && items.length > 0) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIndex((i) => (i + 1) % items.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIndex((i) => (i - 1 + items.length) % items.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applySelection(items[selectedIndex] ?? items[0]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setTriggerState(null); return; }
    }
    if (e.key === 'Escape' && isExpanded) { e.preventDefault(); setIsExpanded(false); return; }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  };

  const handleFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return;
    const next = await readFilesAsAttachments(e.target.files);
    setAttachments((prev) => [...prev, ...next].slice(0, 10));
    e.target.value = ''; textareaRef.current?.focus();
  };

  const canSend = Boolean(draft.trim() || attachments.length > 0);
  const hasModes = canvasMode || deepResearch || planFirst || factCheck || tone !== 'default' || Boolean(clipboardText || workingDir || secondBot);

  return (
    <div className="shrink-0 px-3 pb-2.5 pt-1 sm:px-6 sm:pb-4">
      <div className="relative mx-auto w-full max-w-3xl">
        <div className="mb-1 flex justify-center">
          <button type="button" onClick={() => setIsExpanded((v) => !v)} title={isExpanded ? 'Zmniejsz pole promptu' : 'Powiększ pole promptu'} aria-label={isExpanded ? 'Zmniejsz pole promptu' : 'Powiększ pole promptu'} aria-expanded={isExpanded} className="flex h-5 w-10 items-center justify-center rounded-full border border-white/[0.08] bg-[#141417] text-zinc-400 transition-colors hover:border-[#3B82F6]/40 hover:text-blue-300 cursor-pointer">
            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>

        {(notice || mic.error || mic.status) && (
          <p className={`mb-1.5 rounded-lg border px-2.5 py-1 text-[11px] ${mic.error ? 'border-amber-500/25 bg-amber-500/10 text-amber-200' : 'border-blue-500/25 bg-blue-500/10 text-blue-200'}`}>
            {mic.error || mic.status || notice}
          </p>
        )}

        {scheduleOpen && (
          <ScheduleTaskPopover initialPrompt={draft} onClose={() => setScheduleOpen(false)} onScheduled={(msg) => setNotice(msg)} />
        )}
        {bgArtifactStatus && (
          <div className="mb-1.5 flex items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-[11px] text-blue-200">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            <span className="truncate">{bgArtifactStatus.detail}</span>
          </div>
        )}
        {motion.job && <MotionStudioProgressBar job={motion.job} onCancel={motion.cancelJob} onDismiss={motion.dismissJob} />}
        {motionOpen && <MotionStudioModal initialPrompt={draft} onClose={() => setMotionOpen(false)} onSubmit={motion.startJob} />}
        {artifactOpen && (
          <ArtifactGeneratorModal
            initialTopic={draft}
            selectedModelId={selectedModelId}
            onClose={() => setArtifactOpen(false)}
            onProgress={(_phase, detail) => setBgArtifactStatus({ detail })}
            onGenerated={(msg) => { setBgArtifactStatus(null); setNotice(msg); }}
            onError={(err) => { setBgArtifactStatus(null); setNotice(err); }}
          />
        )}

        {triggerState && items.length > 0 && (
          <CommandAutocomplete trigger={triggerState.trigger} items={items} selectedIndex={selectedIndex} onSelect={applySelection} onHover={setSelectedIndex} />
        )}

        <form onSubmit={(e: FormEvent) => { e.preventDefault(); submit(); }} className="rounded-2xl border border-white/[0.08] bg-[#141417] shadow-lg shadow-black/25 transition-colors focus-within:border-[#3B82F6]/50">
          <PinnedArtifactsBar items={pinnedArtifacts} onUnpin={unpinArtifact} />
          {attachments.length > 0 && <AttachmentStrip attachments={attachments} onRemove={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))} />}
          <ComposerChipsBar
            canvasMode={canvasMode} deepResearch={deepResearch} planFirst={planFirst} factCheck={factCheck}
            tone={tone} clipboardText={clipboardText} workingDir={workingDir} secondBot={secondBot}
            activeTools={activeTokens.tools} activeSkills={activeTokens.skills}
            onClearCanvas={onToggleCanvasMode} onClearDeepResearch={() => setDeepResearch(false)}
            onClearPlanFirst={() => setPlanFirst(false)} onClearFactCheck={() => setFactCheck(false)}
            onClearTone={() => setTone('default')} onClearClipboard={() => setClipboardText(null)}
            onClearWorkingDir={() => setWorkingDir(null)} onClearSecondBot={() => setSecondBot(null)}
          />
          <textarea
            ref={textareaRef} rows={isExpanded ? 10 : 3} value={draft}
            onChange={(e) => { setDraft(e.target.value); syncTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length); }}
            onClick={(e) => syncTrigger(e.currentTarget.value, e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
            onKeyDown={handleKeyDown}
            placeholder={`Message ${botName}... (@ narzędzia, / skille)`}
            aria-label={`Message ${botName}`}
            className={`nx-scroll block w-full resize-none bg-transparent px-3.5 pb-2 pt-3 text-base leading-relaxed text-zinc-100 placeholder:text-zinc-500 outline-none md:text-[14px] ${isExpanded ? 'min-h-[280px] max-h-[55dvh]' : 'min-h-[68px] md:min-h-[76px] max-h-[220px]'}`}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] px-2.5 py-2">
            <div className="flex shrink-0 items-center gap-1.5">
              <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => void handleFiles(e)} />
              <div ref={plusWrapRef} className="relative shrink-0">
                {plusOpen && (
                  <PlusMenu
                    canvasMode={canvasMode} deepResearch={deepResearch} planFirst={planFirst} factCheck={factCheck}
                    tone={tone} workingDir={workingDir} defaultWorkspaceDir={defaultWorkspaceDir}
                    bots={bots} currentBotId={botId} secondBotId={secondBot?.id ?? null}
                    onAddFiles={() => { setPlusOpen(false); fileInputRef.current?.click(); }}
                    onToggleCanvas={() => { setPlusOpen(false); onToggleCanvasMode(); }}
                    onToggleDeepResearch={() => setDeepResearch((v) => !v)}
                    onTogglePlanFirst={() => setPlanFirst((v) => !v)}
                    onToggleFactCheck={() => setFactCheck((v) => !v)}
                    onChangeTone={setTone}
                    onPasteClipboard={() => void handlePasteClipboard()}
                    onSetWorkingDir={setWorkingDir}
                    onSelectSecondBot={setSecondBot}
                    onScheduleTask={() => { setPlusOpen(false); setScheduleOpen(true); }}
                    onOpenArtifactGenerator={() => { setPlusOpen(false); setArtifactOpen(true); }}
                    onOpenMotionStudio={() => { setPlusOpen(false); setMotionOpen(true); }}
                  />
                )}
                <button type="button" disabled={isStreaming} onClick={() => setPlusOpen((v) => !v)} title="Dodaj kontekst lub tryb" aria-label="Dodaj kontekst lub tryb" aria-expanded={plusOpen} className={`flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 md:h-9 md:w-9 items-center justify-center rounded-full border transition-colors disabled:opacity-40 cursor-pointer ${plusOpen || hasModes ? 'border-[#3B82F6]/45 bg-[#3B82F6]/15 text-blue-300' : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:border-white/[0.16] hover:text-white'}`}>
                  <Plus className={`h-4 w-4 transition-transform ${plusOpen ? 'rotate-45' : ''}`} />
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <div className="hidden md:block">
                <ModelSelector selectedModelId={selectedModelId} selectedEffort={selectedEffort} onSelectModel={onSelectModel} disabled={isStreaming} />
              </div>
              <button type="button" disabled={isStreaming || mic.transcribing} onClick={() => void mic.toggle()} title={mic.recording ? 'Zatrzymaj nagrywanie' : 'Dyktowanie głosowe (TinyASR / Whisper)'} aria-label="Dyktowanie głosowe" className={`flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer disabled:opacity-40 ${mic.recording ? 'animate-pulse border-rose-500/60 bg-rose-500/20 text-rose-400' : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:border-white/[0.16] hover:text-white'}`}>
                {mic.transcribing ? <Loader2 className="h-4 w-4 animate-spin" /> : mic.recording ? <Square className="h-3.5 w-3.5 fill-current" /> : <Mic className="h-4 w-4" />}
              </button>
              {contextMeter && <ContextMeter {...contextMeter} />}
              {isStreaming && onStopGeneration ? (
                <button type="button" onClick={onStopGeneration} title="Zatrzymaj generowanie" aria-label="Zatrzymaj generowanie" className="flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.12] bg-[#1B1B20] text-zinc-100 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"><Square className="h-3.5 w-3.5 fill-current" /></button>
              ) : (
                <button type="submit" disabled={!canSend} aria-label="Send message" className="flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-lg bg-[#3B82F6] text-white transition-colors hover:bg-blue-500 disabled:opacity-35 cursor-pointer"><ArrowUp className="h-4 w-4 stroke-[2.2]" /></button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

import {
  ArrowRightLeft, BookOpen, Bot, CheckCircle2, Clock, FileOutput, FileSpreadsheet,
  FileText, Film, Filter, GitBranch, Globe, GraduationCap, Image as ImageIcon,
  Layers, MessageSquare, Plug, Presentation, Repeat, Sparkles, Zap,
} from 'lucide-react';

export interface NodeMeta {
  Icon: typeof Zap;
  color: string;
  chipBg: string;
  accentGradient: string;
  typeLabel: string;
  portTone: 'text' | 'media' | 'doc';
}

const G_TRIGGER = 'from-amber-400/90 to-orange-500/40';
const G_AI = 'from-violet-400/90 to-blue-500/40';
const G_DOC = 'from-blue-400/90 to-cyan-400/40';
const G_IMG = 'from-emerald-400/90 to-teal-400/40';
const G_VID = 'from-rose-400/90 to-amber-400/40';
const G_MCP = 'from-cyan-400/90 to-emerald-400/40';
const G_AUTO = 'from-teal-400/90 to-sky-400/40';
const G_OUT = 'from-lime-400/90 to-emerald-400/40';

export const NODE_META: Record<string, NodeMeta> = {
  trigger: { Icon: Zap, color: 'text-amber-300', chipBg: 'bg-amber-500/15 border-amber-400/30', accentGradient: G_TRIGGER, typeLabel: 'Wyzwalacz', portTone: 'text' },
  prompt: { Icon: MessageSquare, color: 'text-sky-300', chipBg: 'bg-sky-500/15 border-sky-400/30', accentGradient: G_AI, typeLabel: 'Prompt', portTone: 'text' },
  resource: { Icon: FileText, color: 'text-teal-300', chipBg: 'bg-teal-500/15 border-teal-400/30', accentGradient: G_DOC, typeLabel: 'Zasób', portTone: 'doc' },
  asset: { Icon: FileText, color: 'text-teal-300', chipBg: 'bg-teal-500/15 border-teal-400/30', accentGradient: G_DOC, typeLabel: 'Zasób', portTone: 'doc' },
  llm: { Icon: Sparkles, color: 'text-violet-300', chipBg: 'bg-violet-500/15 border-violet-400/30', accentGradient: G_AI, typeLabel: 'LLM', portTone: 'text' },
  agent: { Icon: Bot, color: 'text-indigo-300', chipBg: 'bg-indigo-500/15 border-indigo-400/30', accentGradient: G_AI, typeLabel: 'Agent', portTone: 'text' },
  tool: { Icon: Plug, color: 'text-cyan-300', chipBg: 'bg-cyan-500/15 border-cyan-400/30', accentGradient: G_MCP, typeLabel: 'MCP', portTone: 'text' },
  connector: { Icon: Plug, color: 'text-cyan-300', chipBg: 'bg-cyan-500/15 border-cyan-400/30', accentGradient: G_MCP, typeLabel: 'MCP', portTone: 'text' },
  mcp_tool: { Icon: Plug, color: 'text-cyan-300', chipBg: 'bg-cyan-500/15 border-cyan-400/30', accentGradient: G_MCP, typeLabel: 'MCP', portTone: 'text' },
  document: { Icon: FileSpreadsheet, color: 'text-blue-300', chipBg: 'bg-blue-500/15 border-blue-400/30', accentGradient: G_DOC, typeLabel: 'Dokument', portTone: 'doc' },
  presentation: { Icon: Presentation, color: 'text-cyan-300', chipBg: 'bg-cyan-500/15 border-cyan-400/30', accentGradient: G_DOC, typeLabel: 'Prezentacja', portTone: 'doc' },
  quiz: { Icon: GraduationCap, color: 'text-violet-300', chipBg: 'bg-violet-500/15 border-violet-400/30', accentGradient: G_DOC, typeLabel: 'Quiz', portTone: 'doc' },
  notebooklm: { Icon: BookOpen, color: 'text-emerald-300', chipBg: 'bg-emerald-500/15 border-emerald-400/30', accentGradient: G_MCP, typeLabel: 'NotebookLM', portTone: 'text' },
  notebooklm_query: { Icon: BookOpen, color: 'text-emerald-300', chipBg: 'bg-emerald-500/15 border-emerald-400/30', accentGradient: G_MCP, typeLabel: 'NotebookLM', portTone: 'text' },
  notebooklm_audio: { Icon: BookOpen, color: 'text-emerald-300', chipBg: 'bg-emerald-500/15 border-emerald-400/30', accentGradient: G_MCP, typeLabel: 'NotebookLM', portTone: 'media' },
  notebooklm_source: { Icon: BookOpen, color: 'text-emerald-300', chipBg: 'bg-emerald-500/15 border-emerald-400/30', accentGradient: G_MCP, typeLabel: 'NotebookLM', portTone: 'doc' },
  notebooklm_notes: { Icon: BookOpen, color: 'text-emerald-300', chipBg: 'bg-emerald-500/15 border-emerald-400/30', accentGradient: G_MCP, typeLabel: 'NotebookLM', portTone: 'text' },
  image: { Icon: ImageIcon, color: 'text-emerald-300', chipBg: 'bg-emerald-500/15 border-emerald-400/30', accentGradient: G_IMG, typeLabel: 'Obraz ($0)', portTone: 'media' },
  flow_image: { Icon: ImageIcon, color: 'text-emerald-300', chipBg: 'bg-emerald-500/15 border-emerald-400/30', accentGradient: G_IMG, typeLabel: 'Obraz ($0)', portTone: 'media' },
  video: { Icon: Film, color: 'text-rose-300', chipBg: 'bg-rose-500/15 border-rose-400/30', accentGradient: G_VID, typeLabel: 'Wideo', portTone: 'media' },
  flow_video: { Icon: Film, color: 'text-rose-300', chipBg: 'bg-rose-500/15 border-rose-400/30', accentGradient: G_VID, typeLabel: 'Wideo', portTone: 'media' },
  condition: { Icon: GitBranch, color: 'text-sky-300', chipBg: 'bg-sky-500/15 border-sky-400/30', accentGradient: G_AUTO, typeLabel: 'Warunek', portTone: 'text' },
  approval: { Icon: CheckCircle2, color: 'text-emerald-300', chipBg: 'bg-emerald-500/15 border-emerald-400/30', accentGradient: G_AUTO, typeLabel: 'Zgoda', portTone: 'text' },
  http_request: { Icon: Globe, color: 'text-sky-300', chipBg: 'bg-sky-500/15 border-sky-400/30', accentGradient: G_AUTO, typeLabel: 'HTTP', portTone: 'text' },
  switch_router: { Icon: GitBranch, color: 'text-teal-300', chipBg: 'bg-teal-500/15 border-teal-400/30', accentGradient: G_AUTO, typeLabel: 'Router', portTone: 'text' },
  loop_iterator: { Icon: Repeat, color: 'text-sky-300', chipBg: 'bg-sky-500/15 border-sky-400/30', accentGradient: G_AUTO, typeLabel: 'Pętla', portTone: 'text' },
  merge_aggregator: { Icon: Layers, color: 'text-teal-300', chipBg: 'bg-teal-500/15 border-teal-400/30', accentGradient: G_AUTO, typeLabel: 'Merge', portTone: 'text' },
  delay_wait: { Icon: Clock, color: 'text-zinc-300', chipBg: 'bg-zinc-500/15 border-zinc-400/30', accentGradient: G_AUTO, typeLabel: 'Wait', portTone: 'text' },
  transform_set: { Icon: ArrowRightLeft, color: 'text-teal-300', chipBg: 'bg-teal-500/15 border-teal-400/30', accentGradient: G_AUTO, typeLabel: 'Transform', portTone: 'text' },
  filter_gate: { Icon: Filter, color: 'text-sky-300', chipBg: 'bg-sky-500/15 border-sky-400/30', accentGradient: G_AUTO, typeLabel: 'Filtr', portTone: 'text' },
  output: { Icon: FileOutput, color: 'text-lime-300', chipBg: 'bg-lime-500/15 border-lime-400/30', accentGradient: G_OUT, typeLabel: 'Wyjście', portTone: 'doc' },
};

export function getNodeMeta(kind: string): NodeMeta {
  return NODE_META[kind] ?? {
    Icon: Plug,
    color: 'text-zinc-300',
    chipBg: 'bg-white/[0.06] border-white/[0.12]',
    accentGradient: G_MCP,
    typeLabel: kind,
    portTone: 'text',
  };
}

export function getPortToneClasses(tone: NodeMeta['portTone']): string {
  if (tone === 'media') return 'border-emerald-400/60 bg-[#0D1A15] hover:border-emerald-300 hover:bg-emerald-400';
  if (tone === 'doc') return 'border-violet-400/60 bg-[#171224] hover:border-violet-300 hover:bg-violet-400';
  return 'border-blue-400/60 bg-[#101829] hover:border-blue-300 hover:bg-blue-400';
}

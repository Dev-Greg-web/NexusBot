import { MarkdownRenderer } from './MarkdownRenderer';

export function parseDualBotContent(text: string): { left: string; right: string; synthesis?: string } | null {
  const parts = text.split(/\n{2,}---\n{2,}/);
  if (parts.length < 2) return null;
  if (!parts[0].trimStart().startsWith('### ') || !parts[1].trimStart().startsWith('### ')) return null;
  const third = parts[2]?.trim();
  const isSynth = Boolean(third && (/^###\s*Synteza obu botów/i.test(third) || /^\*⏳\s*Tworzę syntezę/i.test(third)));
  return { left: parts[0].trim(), right: parts[1].trim(), synthesis: isSynth ? third : undefined };
}

export function DualBotMessageView({ dual }: { dual: { left: string; right: string; synthesis?: string } }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#17171C] p-3.5">
          <MarkdownRenderer content={dual.left} />
        </div>
        <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#17171C] p-3.5">
          <MarkdownRenderer content={dual.right} />
        </div>
      </div>
      {dual.synthesis && (
        <div className="rounded-xl border border-[#3B82F6]/25 bg-[#3B82F6]/[0.06] p-3.5">
          <MarkdownRenderer content={dual.synthesis} />
        </div>
      )}
    </div>
  );
}

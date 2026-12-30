import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { BrollSuggestion } from './mediaGenTypes.ts';

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

/**
 * Pure read-only B-roll cue suggestions.
 * NEVER modifies rolka_plan.json or timeline XML automatically.
 */
export function suggestBrollCues(segments: TranscriptSegment[]): BrollSuggestion[] {
  const suggestions: BrollSuggestion[] = [];
  for (const seg of segments) {
    const duration = Math.max(0, seg.endSec - seg.startSec);
    if (duration < 2.5 || !seg.text.trim()) continue;
    suggestions.push({
      id: `broll-${randomUUID().slice(0, 8)}`,
      startSec: seg.startSec,
      endSec: seg.endSec,
      reason: `Visual cutaway opportunity (${duration.toFixed(1)}s segment).`,
      suggestedPrompt: `Cinematic B-roll illustrating: ${seg.text.trim().slice(0, 120)}`,
      status: 'suggested',
    });
  }
  return suggestions;
}

/**
 * Attaches an explicitly user-approved B-roll clip to rolka_plan.json.
 */
export function attachApprovedBroll(
  planPath: string,
  suggestion: BrollSuggestion,
  videoAssetId: string,
): { ok: true; planPath: string } | { ok: false; error: string } {
  if (!fs.existsSync(planPath)) {
    return { ok: false, error: `Plan file not found: ${planPath}` };
  }
  const raw = fs.readFileSync(planPath, 'utf8');
  const plan = JSON.parse(raw) as Record<string, unknown>;
  const existing = Array.isArray(plan.brollClips) ? plan.brollClips : [];
  plan.brollClips = [
    ...existing,
    {
      suggestionId: suggestion.id,
      startSec: suggestion.startSec,
      endSec: suggestion.endSec,
      videoAssetId,
      approvedAt: new Date().toISOString(),
    },
  ];
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');
  return { ok: true, planPath };
}

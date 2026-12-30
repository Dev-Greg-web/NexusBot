import {
  resolveMotionDimensions,
  type MotionGenerateRequest,
  type MotionStoryboard,
  type MotionVisionAuditResult,
} from './motionTypes.ts';

const MOTION_SKILL_RULES = `
## NEXUS MOTION DESIGN SKILL (Strict Prompt-Faithful Commercial Quality)
You are a senior motion designer building bespoke React + Remotion compositions strictly depicting the user's exact subject.

### Hard Anti-Generic Rules (ZERO Tolerance)
- NEVER invent generic filler screens, SaaS boxes, or marketing buzzword cards unrelated to the user's prompt.
- NEVER use placeholder headings, generic single-box UI mockups, or unrelated circular emblem badges unless the user explicitly requested them.
- EVERY visual layer, SVG illustration, text label, and camera move must unmistakably depict the user's actual subject from the storyboard.

### Mandatory Visual & Animation Principles
1. **Separate \`<Sequence>\` Per Storyboard Scene**: Build a dedicated \`<Sequence from={...} durationInFrames={...}>\` block for EVERY scene in the storyboard (cuts every 1.5–3s). NEVER hold one static card across the entire video.
2. **Zero Linear Stiff Motion**: Use \`spring()\` (damping 12–18, stiffness 120–220, mass 0.7–1.0) OR \`interpolate(..., { easing: Easing.bezier(0.22, 1, 0.36, 1), extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })\`.
3. **True CSS 3D & Multi-Layer Depth**:
   - Use \`perspective: 1200\`, \`transformStyle: 'preserve-3d'\`, \`rotateX\`, \`rotateY\`, \`translateZ\`, and smooth \`scale\` camera drifts.
   - Rich multi-layer background matching the storyboard palette (never flat pure black).
   - Crisp foreground UI with high figure-ground contrast (≥ 4.5:1) and zero overlapping text over lines/shapes.
4. **Tactile Micro-Interactions**: Inline SVG motifs tailored to the prompt (e.g., for maps: 3D street grid, buildings, glowing SVG route with \`strokeDashoffset\`, moving marker, dropping pin, search typing bar; for products: crisp hero device, reveal wipes, kinetic typography).
5. **Safe Margins & Typography**:
   - Keep ALL key text and cards inside safe margins (**80px** left/right/top/bottom; on 9:16 leave bottom **160px** clear).
   - Use \`fontFamily: "'SF Pro Display', 'Inter', system-ui, sans-serif"\`.

### Strict Remotion Code Contract
- Import ONLY from \`'react'\` and \`'remotion'\`. NO external packages, NO lucide-react, NO URLs, NO \`fetch()\`, NO \`staticFile()\`.
- Draw all icons, cursors, pins, streets, buildings, and logos as clean inline \`<svg>\` elements.
- Export BOTH \`export const MotionScene: React.FC = () => { ... };\` AND \`export default MotionScene;\`.
- Use \`useCurrentFrame()\` and \`useVideoConfig()\` for ALL timing (no CSS \`@keyframes\` or \`transition\`).
- Ensure TypeScript strict mode passes (no implicit \`any\`, no unused variables/imports). Inline \`React.CSSProperties\` only.

### Output Format (STRICT)
Return EXACTLY two fenced code blocks and nothing else:
1. \`\`\`tsx ... \`\`\` with the complete, self-contained \`MotionScene\` component.
2. \`\`\`json ... \`\`\` with SFX cues synced to scene cuts and motion hits:
\`\`\`json
{
  "title": "Short title matching the user prompt",
  "sfx": [
    { "timeSec": 0.15, "type": "whoosh", "volume": 0.65 },
    { "timeSec": 1.6, "type": "click", "volume": 0.7 }
  ]
}
\`\`\`
Allowed SFX \`type\`: \`whoosh\`, \`pop\`, \`tick\`, \`click\`, \`riser\`, \`impact\`. Volume: \`0.1\`–\`0.95\`.
`.trim();

const MOTION_FIX_RULES = [
  'You are fixing a React + Remotion `MotionScene` component strictly matching the user prompt.',
  'Rules: import ONLY from `react` and `remotion`. NO external packages, URLs, fetch(), staticFile(), or CSS keyframes/transitions.',
  'Export BOTH `export const MotionScene: React.FC = () => { ... };` AND `export default MotionScene;`.',
  'Keep separate `<Sequence>` blocks per scene, CSS 3D depth, safe margins (80px; bottom 160px on 9:16), high contrast, and zero generic placeholder labels.',
  'Use `useCurrentFrame()` / `useVideoConfig()` + `spring()` / clamped `interpolate()` only. Inline `React.CSSProperties` only.',
  'Output ONLY: 1) ```tsx``` block with full fixed code, 2) ```json``` block `{ "title": string, "sfx": [{ "timeSec": number, "type": "whoosh"|"pop"|"tick"|"click"|"riser"|"impact", "volume": 0.1-0.95 }] }`.',
].join('\n');

function compactTraceback(raw: string, maxLines = 25, maxChars = 1800): string {
  const lines = raw.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
  const kept = lines.length > maxLines ? [...lines.slice(0, maxLines), `... (+${lines.length - maxLines} more lines)`] : lines;
  return kept.join('\n').slice(0, maxChars);
}

function dedupeIssues(issues: string[], maxCount = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of issues) {
    const clean = raw.trim().slice(0, 180);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

function compactFixCode(code: string, maxChars = 10500): string {
  const trimmed = code.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const head = trimmed.slice(0, Math.round(maxChars * 0.65));
  const tail = trimmed.slice(-Math.round(maxChars * 0.3));
  return `${head}\n// ... [truncated for token budget] ...\n${tail}`;
}

function compactStoryboardSummary(sb?: MotionStoryboard): string {
  if (!sb || !sb.scenes.length) return '';
  return sb.scenes.map((s) => `- S${s.id} ${s.startSec}-${s.endSec}s: ${s.visualGoal.slice(0, 90)}${s.onScreenText ? ` | "${s.onScreenText.slice(0, 40)}"` : ''}`).join('\n');
}

function formatSpecBlock(req: MotionGenerateRequest): string {
  const { width, height } = resolveMotionDimensions(req.aspectRatio);
  const totalFrames = Math.round(req.durationSec * req.fps);
  return [
    `- Format: ${req.aspectRatio} (${width}x${height} px)`,
    `- Duration: ${req.durationSec} seconds (${totalFrames} frames at ${req.fps} fps)`,
    `- SFX Enabled: ${req.enableSfx ? 'YES — sync cues to scene cuts and key interactions' : 'NO — return empty sfx array'}`,
  ].join('\n');
}

export function buildMotionStoryboardPrompt(req: MotionGenerateRequest): { system: string; user: string } {
  const targetScenes = req.durationSec <= 6 ? '4' : req.durationSec <= 10 ? '4–5' : '5–6';
  const system = [
    'You are a Senior Film Director & Motion Designer creating a concrete visual storyboard JSON for a Remotion video.',
    'Break the user prompt into dynamic scenes with crisp cuts every 1.5–3 seconds.',
    'NEVER invent generic SaaS/marketing filler cards, single-box layouts, or unrelated generic badges.',
    'Every single scene MUST depict the concrete subject from the user prompt with specific 3D camera moves, layered props, and exact short on-screen text.',
    'For example, if the prompt is about Google Maps: scene 1 search bar typing, scene 2 3D perspective(1200px) rotateX(55deg) street grid & buildings flyover, scene 3 glowing route drawing with moving marker, scene 4 dropping pin + arrival card, scene 5 logo/CTA outro.',
    'Respond ONLY with a valid JSON object matching this exact schema (no prose outside JSON):',
    '{ "title": string, "palette": string[], "scenes": [{ "id": number, "startSec": number, "endSec": number, "visualGoal": string, "camera3d": string, "motion": string, "keyElements": string[], "onScreenText": string }] }',
  ].join('\n');

  const user = [
    `Create a ${targetScenes}-scene storyboard strictly matching:`,
    `"${req.prompt.trim()}"`,
    '',
    'Video Specifications:',
    formatSpecBlock(req),
    '',
    `Scenes must cover 0s to ${req.durationSec}s continuously with NO gaps.`,
  ].join('\n');
  return { system, user };
}

export function buildMotionScenePrompt(
  req: MotionGenerateRequest,
  storyboard?: MotionStoryboard,
): { system: string; user: string } {
  const sbBlock = storyboard
    ? [
        '',
        'APPROVED STORYBOARD (implement EVERY scene as its own <Sequence from={...} durationInFrames={...}>):',
        JSON.stringify(storyboard, null, 2),
      ].join('\n')
    : '';
  const user = [
    'Create a bespoke, multi-scene React + Remotion animation strictly matching:',
    `"${req.prompt.trim()}"`,
    '',
    'Video Specifications:',
    formatSpecBlock(req),
    sbBlock,
    '',
    'Respond ONLY with the ```tsx``` block followed by the ```json``` SFX cue block.',
  ].join('\n');
  return { system: MOTION_SKILL_RULES, user };
}

export function buildMotionCompileFixPrompt(
  currentCode: string,
  compilerError: string,
  req: MotionGenerateRequest,
): { system: string; user: string } {
  const user = [
    'Fix ALL compilation or validation errors below while keeping the scene strictly on-topic.',
    formatSpecBlock(req),
    'Error (top lines):',
    '```text',
    compactTraceback(compilerError, 25, 1800),
    '```',
    'Current Code:',
    '```tsx',
    compactFixCode(currentCode, 10500),
    '```',
    'Respond ONLY with the fixed ```tsx``` block and ```json``` SFX block.',
  ].join('\n');
  return { system: MOTION_FIX_RULES, user };
}

export function buildMotionVisionAuditPrompt(
  req: MotionGenerateRequest,
  timestampsSec: number[],
): { system: string; user: string } {
  const { width, height } = resolveMotionDimensions(req.aspectRatio);
  const system = [
    'You are a strict Motion Design Art Director reviewing rendered PNG preview frames of a Remotion animation.',
    'Inspect ALL attached frames carefully for:',
    '1. TOPIC MATCH (CRITICAL): Do the frames visibly depict what the user prompt asked for (e.g. for Google Maps: streets, map grid, route line, pin, search/arrival card)? Reject IMMEDIATELY (topicMatches: false, approved: false) if the frames show generic unrelated UI, placeholder boxes, or marketing filler slogans instead of the requested subject.',
    '2. OVERLAP & COLLISIONS: Any text colliding with lines, shapes, pins, or other labels.',
    '3. READABILITY & EMPTY FRAMES: Low-contrast/tiny/clipped text, overflow past margins, or blank/pure-black frames.',
    '4. VISUAL VARIETY: Multiple distinct visual scenes/angles rather than one static box.',
    'Respond ONLY with a strict JSON object (no markdown prose outside JSON):',
    '{ "approved": boolean, "score": number (1-10), "topicMatches": boolean, "issues": string[], "fixInstructions": string }',
    'Set approved: true ONLY if topicMatches is true AND score >= 7 AND there are no severe overlap/clipping/blank defects.',
  ].join('\n');

  const user = [
    `Original user prompt: "${req.prompt.trim()}"`,
    `Resolution: ${width}x${height} (${req.aspectRatio}), duration: ${req.durationSec}s.`,
    `Attached ${timestampsSec.length} preview frames in chronological order at: ${timestampsSec.map((t) => `${t.toFixed(2)}s`).join(', ')}.`,
    'Audit strictly and return the JSON verdict.',
  ].join('\n');
  return { system, user };
}

export function buildMotionVisionFixPrompt(
  currentCode: string,
  audit: MotionVisionAuditResult,
  req: MotionGenerateRequest,
  storyboard?: MotionStoryboard,
): { system: string; user: string } {
  const issues = dedupeIssues(audit.issues, 6);
  const sbLines = compactStoryboardSummary(storyboard);
  const user = [
    `Vision rejected preview (${audit.score}/10 | topicMatches: ${audit.topicMatches === false ? 'NO — REBUILD' : 'YES'}).`,
    `Prompt: "${req.prompt.trim().slice(0, 260)}"`,
    formatSpecBlock(req),
    sbLines ? `Storyboard:\n${sbLines}` : '',
    'Issues:',
    ...(issues.length ? issues.map((it) => `- ${it}`) : ['- Improve visual clarity and topic fidelity.']),
    audit.fixInstructions ? `Fix: ${audit.fixInstructions.trim().slice(0, 420)}` : '',
    'Current Code:',
    '```tsx',
    compactFixCode(currentCode, 9500),
    '```',
    'Respond ONLY with the improved ```tsx``` block and ```json``` SFX block.',
  ].filter(Boolean).join('\n');
  return { system: MOTION_FIX_RULES, user };
}

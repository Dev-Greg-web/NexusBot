import { resolveMotionDimensions, type MotionGenerateRequest, type MotionVisionAuditResult } from './motionTypes.ts';

const MOTION_SKILL_RULES = `
## NEXUS MOTION DESIGN SKILL (Reference-Grade Commercial Quality)
You are a senior motion designer building bespoke React + Remotion compositions inspired by flagship product commercials (Apple Intelligence glass reels, 3D perspective Google Maps navigation flyovers, high-tempo Opus glassmorphism edits).

### Mandatory Visual & Animation Principles
1. **Zero Linear Stiff Motion**: Every single movement, scale, opacity, blur, and rotation MUST use \`spring()\` (damping 12-18, stiffness 120-220, mass 0.7-1.0) OR \`interpolate(..., { easing: Easing.bezier(0.22, 1, 0.36, 1), extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })\`. Never leave linear interpolation for hero motion.
2. **Dynamic Commercial Rhythm**: Break the video into 5-8 distinct visual beats using \`<Sequence>\` or crisp frame windows. Trigger a clear state, camera, or layout change every **0.6s – 1.5s**. Avoid empty or dark dead frames (especially around 0.5s and 95% duration).
3. **Layered Depth & Volumetric Lighting**:
   - Rich studio background (deep midnight \`#030712\`/\`#050816\` with glowing indigo/cyan/blue horizon orbs OR crisp editorial light halftone \`#F4F6FB\` with subtle grid dots).
   - Animated radial-gradient volumetric glow layers with \`filter: 'blur(70px)'\` drifting gently behind the hero.
   - Crisp foreground UI with clear figure-ground contrast (≥ 4.5:1 for body text).
4. **True CSS 3D & Glassmorphism**:
   - Use \`perspective: 1200\`, \`transformStyle: 'preserve-3d'\`, \`rotateX\`, \`rotateY\`, and \`translateZ\` for floating cards, phone mockups, dashboards, or angled 3D maps/charts.
   - Glass panels: \`backdropFilter: 'blur(20px)'\`, translucent fill (\`rgba(255,255,255,0.08)\` to \`rgba(15,23,42,0.58)\`), specular rim \`border: '1px solid rgba(255,255,255,0.24)'\`, and \`boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35), 0 24px 60px rgba(0,0,0,0.45)'\`.
5. **Tactile Micro-Interactions**:
   - Combine kinetic typography (bold tight tracking \`-0.03em\`, word-by-word spring entrances) with crisp SVG UI motifs: animated cursor with click compression & ripple ring, typing bar with blinking caret, smooth progress bar \`0% -> 100%\` with specular shimmer, animated SVG route/chart lines via \`strokeDashoffset\`, or audio waveform pills.
6. **Safe Margins & Typography**:
   - Keep ALL important text, cards, and numbers inside safe margins (at least **80px** from left/right/top/bottom on 1080p; on 9:16 keep hero centered and clear of bottom 160px).
   - Use \`fontFamily: "'SF Pro Display', 'Inter', system-ui, sans-serif"\` (already loaded by wrapper).
   - Zero overlapping labels, zero clipped headlines, zero overflow out of frame.
   - Keep typography crisp, bold, and legible at mobile preview size.

### Strict Remotion Code Contract
- Import ONLY from \`'react'\` and \`'remotion'\`. NO external packages, NO lucide-react, NO external URLs, NO \`fetch()\`, NO local file paths, NO \`staticFile()\`.
- Draw all icons, cursors, pins, charts, and logos as clean inline \`<svg>\` elements.
- Export BOTH \`export const MotionScene: React.FC = () => { ... };\` AND \`export default MotionScene;\`.
- Use \`useCurrentFrame()\` and \`useVideoConfig()\` for ALL timing (do NOT rely on CSS \`@keyframes\` or \`transition\` which break deterministic rendering).
- Ensure TypeScript strict mode passes (no implicit \`any\`, no unused variables or imports).
- Use inline styles (\`React.CSSProperties\`) — do NOT import external CSS files.

### Output Format (STRICT)
Return EXACTLY two fenced code blocks and nothing else:
1. \`\`\`tsx ... \`\`\` containing the complete, self-contained, compilable \`MotionScene\` component.
2. \`\`\`json ... \`\`\` containing SFX cues synced to your visual beats:
\`\`\`json
{
  "title": "Short English or Polish Title",
  "sfx": [
    { "timeSec": 0.15, "type": "whoosh", "volume": 0.65 },
    { "timeSec": 1.1, "type": "click", "volume": 0.7 }
  ]
}
\`\`\`
Allowed SFX \`type\` values: \`whoosh\`, \`pop\`, \`tick\`, \`click\`, \`riser\`, \`impact\`.
Volume must be between \`0.1\` and \`0.95\`. Place cues at real animation hits (transitions, clicks, reveals, progress completion, final logo).
`.trim();

function formatSpecBlock(req: MotionGenerateRequest): string {
  const { width, height } = resolveMotionDimensions(req.aspectRatio);
  const totalFrames = Math.round(req.durationSec * req.fps);
  return [
    `- Format: ${req.aspectRatio} (${width}x${height} px)`,
    `- Duration: ${req.durationSec} seconds (${totalFrames} frames at ${req.fps} fps)`,
    `- SFX Enabled: ${req.enableSfx ? 'YES — provide well-timed cues across the full timeline' : 'NO — still return a valid empty or minimal sfx array'}`,
  ].join('\n');
}

export function buildMotionScenePrompt(req: MotionGenerateRequest): { system: string; user: string } {
  const user = [
    `Create a bespoke, flagship-quality motion-design animation for:`,
    `"${req.prompt.trim()}"`,
    '',
    'Video Specifications:',
    formatSpecBlock(req),
    '',
    'Make every beat visually rich, tightly choreographed, and safe inside the frame margins.',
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
    'Your previous Remotion `MotionScene` code failed TypeScript/bundle compilation.',
    'Fix ALL compilation errors while preserving the visual design quality and animation choreography.',
    '',
    'Video Specifications:',
    formatSpecBlock(req),
    '',
    'Compiler / Bundler Error:',
    '```text',
    compilerError.slice(0, 3500),
    '```',
    '',
    'Current Code:',
    '```tsx',
    currentCode,
    '```',
    '',
    'Respond ONLY with the fixed ```tsx``` block followed by the ```json``` SFX cue block.',
  ].join('\n');
  return { system: MOTION_SKILL_RULES, user };
}

export function buildMotionVisionAuditPrompt(
  req: MotionGenerateRequest,
  timestampsSec: number[],
): { system: string; user: string } {
  const { width, height } = resolveMotionDimensions(req.aspectRatio);
  const system = [
    'You are a strict Senior Motion Design Art Director reviewing rendered PNG preview frames of a Remotion animation.',
    'Inspect ALL attached frames carefully for:',
    '1. Clipped, cut-off, or overflowing text/cards near the edges.',
    '2. Overlapping text elements or unreadable low-contrast typography.',
    '3. Empty, blank, frozen, or pure-black frames (especially early 0.5s or final 95%).',
    '4. Weak composition, poor spacing, or amateur/flat layout lacking depth and polish.',
    'Respond ONLY with a strict JSON object (no markdown commentary outside JSON):',
    '{ "approved": boolean, "score": number (1-10), "issues": string[], "fixInstructions": string }',
    'Approve (approved: true) only if score >= 7 and there are NO severe clipping, overlap, blank frame, or contrast defects.',
  ].join('\n');

  const user = [
    `Original creative brief: "${req.prompt.trim()}"`,
    `Resolution: ${width}x${height} (${req.aspectRatio}), duration: ${req.durationSec}s.`,
    `Attached ${timestampsSec.length} preview frames in chronological order at timestamps: ${timestampsSec.map((t) => `${t.toFixed(2)}s`).join(', ')}.`,
    'Audit these frames and return the JSON verdict.',
  ].join('\n');
  return { system, user };
}

export function buildMotionVisionFixPrompt(
  currentCode: string,
  audit: MotionVisionAuditResult,
  req: MotionGenerateRequest,
): { system: string; user: string } {
  const user = [
    'The Art Director Vision Audit rejected the previous render preview frames.',
    'Fix EVERY reported issue in the React + Remotion code while elevating polish, contrast, spacing, and visual depth.',
    '',
    'Video Specifications:',
    formatSpecBlock(req),
    '',
    `Audit Score: ${audit.score}/10`,
    'Reported Issues:',
    ...audit.issues.map((it) => `- ${it}`),
    '',
    `Concrete Fix Instructions: ${audit.fixInstructions}`,
    '',
    'Current Code:',
    '```tsx',
    currentCode,
    '```',
    '',
    'Respond ONLY with the improved ```tsx``` block followed by the ```json``` SFX cue block.',
  ].join('\n');
  return { system: MOTION_SKILL_RULES, user };
}

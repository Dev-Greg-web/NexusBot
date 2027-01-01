import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_NEXUS_REEL_DIRECTOR_SKILL = [
  '# NEXUS Autonomous 3D Reel Director Skill',
  '- Structure every reel into 5 crisp scenes engineered around a music drop at ~4.0s:',
  '  1) 0.0-2.0s Pattern Interrupt Hook (instant 3D camera move, zero slow fade-ins).',
  '  2) 2.0-4.0s Tension & Riser build-up with high-contrast background shift.',
  '  3) ~4.0s The Drop & Hero 3D Reveal (Three.js depth, rim light, bloom).',
  '  4) Mid-section Beat-Matched Feature Montage (dynamic cuts, no static slides).',
  '  5) Final 2.5-3.5s Climax & exact requested CTA (DEMO | FEEDBACK | CONTRIBUTORS | AUTO).',
  '- Mobile Safe Zones (9:16): keep text/UI >= 80px from top/sides and >= 220px above the bottom.',
  '- Deterministic Render: Three.js + GSAP driven by frame time t -> FFmpeg H.264 MP4 (yuv420p, +faststart, AAC 192k).',
  '- Auto-QA: verify exact duration (+/-0.35s), zero black/frozen segments, clear voiceover with -6 dB music ducking.',
  '- Never use generic filler ("Dashboard", "Explore the Future", standalone "AI").',
  '- Return each deliverable under a clean Markdown heading in its own ```plaintext ... ``` block (### Prompt do Lyria 3.5, optional ### Voiceover Script, ### YouTube Shorts, ### TikTok, ### Instagram Reels).',
].join('\n');

const SKILL_FILE_PATH = path.resolve(process.cwd(), 'docs', 'skills', 'NEXUS_REEL_DIRECTOR_SKILL.md');

export function loadNexusReelDirectorSkill(skillPath: string = SKILL_FILE_PATH): string {
  try {
    if (fs.existsSync(skillPath)) {
      const content = fs.readFileSync(skillPath, 'utf8').trim();
      if (content.length > 100) return content;
    }
  } catch {
    // Fall back to embedded skill text below
  }
  return DEFAULT_NEXUS_REEL_DIRECTOR_SKILL;
}

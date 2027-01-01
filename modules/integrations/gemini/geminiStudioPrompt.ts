import { getVideoStylePreset } from '../../motion-studio/videoStylePresets.ts';
import type { GeminiSocialCaptions, GeminiStudioConfig, GeminiWorkflowState } from './geminiStudioTypes.ts';
import { loadNexusReelDirectorSkill } from './nexusReelDirectorSkill.ts';

const QUALITY_LABELS: Record<NonNullable<GeminiStudioConfig['quality']>, string> = {
  preview_540p_30: '540p · 30 fps (fast preview)',
  fullhd_1080p_30: 'Full HD 1080p · 30 fps (optimal for Gemini Task)',
  fullhd_1080p_60: 'Full HD 1080p · 60 fps (high smoothness)',
  uhd_1440p_4k: '1440p / 4K (segmented high-res target)',
};

const BG_LABELS: Record<NonNullable<GeminiStudioConfig['backgroundMode']>, string> = {
  dynamic_contrast: 'Dynamic background polarity flips (high contrast cuts)',
  solid_dark: 'Consistent dark obsidian background',
  solid_light: 'Consistent crisp light/white background',
  gradient_shader: 'Flowing gradient / shader mesh background',
};

const PACING_LABELS: Record<NonNullable<GeminiStudioConfig['pacing']>, string> = {
  calm: 'Calm (editorial, breathing room)',
  balanced: 'Balanced (clean modern pacing)',
  viral: 'High dynamism (viral hooks & fast cuts)',
  hyper_cut: 'Extreme (hyper-cut, kinetic punches)',
};

const THREE_D_LABELS: Record<NonNullable<GeminiStudioConfig['threeDLevel']>, string> = {
  off: 'Disabled (pure crisp 2D motion graphics)',
  subtle: 'Subtle 3D (UI card tilt & parallax)',
  full: 'Full 3D (Three.js cameras, depth, lighting)',
};

function ctaInstruction(cta: GeminiStudioConfig['cta'], lang: GeminiStudioConfig['language']): string {
  if (cta === 'AUTO') {
    return lang === 'PL'
      ? 'CTA: AUTO — dobierz najsilniejsze wezwanie do działania (DEMO, FEEDBACK lub CONTRIBUTORS).'
      : 'CTA: AUTO — choose the strongest natural CTA (DEMO, FEEDBACK, or CONTRIBUTORS).';
  }
  if (lang === 'PL') {
    if (cta === 'DEMO') return 'CTA: DEMO — zachęć widza do komentarza „DEMO” lub sprawdzenia wersji testowej NEXUS.';
    if (cta === 'FEEDBACK') return 'CTA: FEEDBACK — poproś o opinię w komentarzu, co dodać jako pierwsze.';
    return 'CTA: CONTRIBUTORS — zaproś developerów do współtworzenia NEXUS na GitHubie.';
  }
  if (cta === 'DEMO') return 'CTA: DEMO — invite viewers to comment "DEMO" or try the live NEXUS demo.';
  if (cta === 'FEEDBACK') return 'CTA: FEEDBACK — ask viewers what feature or workflow they want next.';
  return 'CTA: CONTRIBUTORS — invite builders and developers to contribute to NEXUS on GitHub.';
}

export function buildAutonomous3DReelPrompt(config: GeminiStudioConfig): string {
  const sourceLabel = config.source === 'plan_90' && config.day
    ? `Plan 90 dni — Day ${config.day}${config.dayType ? ` (${config.dayType})` : ''}`
    : 'Custom Topic';

  const preset = getVideoStylePreset(config.stylePresetId);
  const styleLines = [
    `Visual Style Preset: ${preset.name} (${preset.id})`,
    `Style Directives: ${preset.promptDirectives}`,
    ...(config.customStyle?.trim() ? [`Custom Style Notes: ${config.customStyle.trim()}`] : []),
    ...(config.referenceFilePath ? [`Reference Style File: ${config.referenceFilePath}`] : []),
  ];

  const captionRule = config.captions
    ? config.captionStyle === 'kinetic_center'
      ? 'Captions: ENABLED — dynamic kinetic center-screen captions synced to beats, high contrast, safe margins.'
      : config.captionStyle === 'bottom_ass'
        ? 'Captions: ENABLED — clean bottom .ass subtitles with crisp outline for mobile readability.'
        : 'Captions: ENABLED — generate clean .ass/.srt subtitle file with precise timestamps for FFmpeg burn-in.'
    : 'Captions: DISABLED — no text subtitles overlay.';

  const voiceoverRule = config.voiceover
    ? `Voiceover: ENABLED (${config.voiceoverLang}) — write a punchy spoken script (~${Math.round(config.durationSec * 2.3)} words) timed to ${config.durationSec}s for local Edge/Piper TTS.`
    : 'Voiceover: DISABLED — rely on kinetic visuals and music/SFX.';

  const isCustomMusic = config.musicMode === 'custom_upload' || config.musicMode === 'custom_file';
  const musicRule = config.musicMode === 'lyria_web'
    ? 'Music: Lyria 3.5 Web (Pro subscription, 0 API cost) — output an exact instrumental music prompt with BPM, mood, and a clear drop around 3–5s.'
    : isCustomMusic
      ? `Music: Custom uploaded audio (.mp3/.wav)${config.customMusicPath ? ` [${config.customMusicPath}]` : ''} — cut scenes cleanly to its beat and drop.`
      : 'Music: NONE — design pacing around SFX and/or voiceover.';

  const sfxRule = config.sfx
    ? `SFX: ENABLED (${config.sfxIntensity === 'punchy' ? 'punchy / prominent' : 'subtle / tasteful'}) — include crisp whooshes, UI clicks, risers, and hits with timestamps.`
    : 'SFX: DISABLED — no sound effect cues.';

  const qualityLabel = QUALITY_LABELS[config.quality ?? 'fullhd_1080p_30'];
  const bgLabel = BG_LABELS[config.backgroundMode ?? 'dynamic_contrast'];
  const pacingLabel = PACING_LABELS[config.pacing ?? 'viral'];
  const threeDLabel = THREE_D_LABELS[config.threeDLevel ?? 'full'];

  const embeddedSkill = loadNexusReelDirectorSkill();

  return [
    embeddedSkill,
    '',
    '=== PROJECT BRIEF (Stage 1: Concept + Music Prompt) ===',
    `Source: ${sourceLabel}`,
    `Topic: ${config.topic}`,
    `Format: ${config.aspect} | Duration: ${config.durationSec}s | Quality: ${qualityLabel} | Language: ${config.language}`,
    ctaInstruction(config.cta, config.language),
    '',
    'Visual Style:',
    ...styleLines.map((l) => `- ${l}`),
    '',
    'Production Settings:',
    `- Background: ${bgLabel}`,
    `- Pacing / Dynamism: ${pacingLabel}`,
    `- 3D Elements: ${threeDLabel}`,
    `- ${captionRule}`,
    `- ${voiceoverRule}`,
    `- ${musicRule}`,
    `- ${sfxRule}`,
    '',
    'Required Creative Direction:',
    '- Return a clean, well-formatted **Markdown Promptbook** (NO PDF export needed) containing the complete 5-scene storyboard, exact Lyria 3.5 music prompt, optional Voiceover Script, and YouTube Shorts / TikTok / Instagram Reels captions.',
    '- Strong hero hook in the first 1.5 seconds (pattern interrupt).',
    '- Show concrete NEXUS product value (no generic "dashboard" or "explore the future" filler).',
    '- Keep frame motion energetic, readable on mobile, and aligned to the CTA ending.',
    '',
    'Return EACH item under its heading in a separate ```plaintext ... ``` block (so Gemini shows a clean Copy button on each box):',
    '### Prompt do Lyria 3.5',
    '```plaintext',
    isCustomMusic ? 'CUSTOM_UPLOAD' : '<Detailed instrumental prompt for Lyria 3.5 Web matching duration, BPM, mood, and drop timing>',
    '```',
    ...(config.voiceover
      ? ['', '### Voiceover Script', '```plaintext', `<Spoken script in ${config.voiceoverLang} for local TTS>`, '```']
      : []),
    '',
    '### YouTube Shorts',
    '```plaintext',
    '<YouTube Shorts title + description + hashtags + CTA>',
    '```',
    '',
    '### TikTok',
    '```plaintext',
    '<TikTok hook caption + hashtags + CTA>',
    '```',
    '',
    '### Instagram Reels',
    '```plaintext',
    '<Instagram Reels caption + hashtags + CTA>',
    '```',
  ].join('\n');
}

export function buildStep3RenderPrompt(state: GeminiWorkflowState): string {
  const { config } = state;
  const preset = getVideoStylePreset(config.stylePresetId);
  const audioLine = state.musicPath
    ? `Attached music track: ${state.musicPath}. Automatically select the strongest EXACT ${config.durationSec}s slice with the drop right at the start and beat-match scene cuts.`
    : config.musicMode === 'none'
      ? 'No background music track — time cuts strictly to SFX and pacing.'
      : `Select the strongest EXACT ${config.durationSec}s slice with the drop at the start and align cuts to the beat.`;

  const voLine = config.voiceover
    ? `Voiceover (${config.voiceoverLang}): ENABLED.${state.voiceoverPath ? ` Audio at ${state.voiceoverPath}.` : ''} Leave headroom (-6 dB music ducking applied locally if needed).`
    : 'Voiceover: DISABLED.';

  return [
    '=== NEXUS Video Studio — Stage 3: Final Render (Gemini Task) ===',
    `Project ID: ${state.projectId}`,
    `Topic: ${config.topic}`,
    `Style: ${preset.name} (${preset.id})${config.customStyle ? ` | Custom: ${config.customStyle}` : ''}`,
    `Format: ${config.aspect} | Exact Duration: ${config.durationSec}s | Quality: ${QUALITY_LABELS[config.quality ?? 'fullhd_1080p_30']} | Language: ${config.language}`,
    `Background: ${BG_LABELS[config.backgroundMode ?? 'dynamic_contrast']} | Pacing: ${PACING_LABELS[config.pacing ?? 'viral']} | 3D: ${THREE_D_LABELS[config.threeDLevel ?? 'full']}`,
    ctaInstruction(config.cta, config.language),
    audioLine,
    voLine,
    ...(state.sceneConcept?.trim() ? ['', 'Storyboard / Concept (from Promptbook):', state.sceneConcept.trim().slice(0, 2200), ''] : []),
    config.captions ? `Captions: ENABLED (${config.captionStyle}).` : 'Captions: DISABLED.',
    config.sfx ? `SFX: ENABLED (${config.sfxIntensity ?? 'punchy'}).` : 'SFX: DISABLED.',
    '',
    'Render Instructions:',
    '1. Build the animated sequence with smooth easing (no static slides) matching the style preset.',
    '2. Render and mux into a single H.264 MP4 (+faststart) ready for Shorts/TikTok/Reels.',
    '3. Output final captions under ### YouTube Shorts, ### TikTok, and ### Instagram Reels — each inside its own ```plaintext ... ``` block.',
  ].join('\n');
}

const HEADING_PATTERNS: Record<string, string> = {
  LYRIA_MUSIC_PROMPT: 'Prompt\\s+do\\s+Lyria\\s*3\\.5|Lyria\\s*3\\.5\\s*Prompt',
  VOICEOVER_SCRIPT: 'Voiceover\\s+Script|Lektor',
  YT_CAPTION: 'YouTube\\s+Shorts|YT\\s+Caption',
  TIKTOK_CAPTION: 'TikTok(?:\\s+Caption)?',
  IG_CAPTION: 'Instagram\\s+Reels|IG\\s+Caption',
};

function cleanBlockValue(val?: string): string | undefined {
  const trimmed = val?.trim();
  if (!trimmed || /^NONE$/i.test(trimmed) || /^CUSTOM_UPLOAD$/i.test(trimmed)) return undefined;
  return trimmed;
}

export function extractTaggedBlock(raw: string, tag: string): string | undefined {
  const headingReStr = HEADING_PATTERNS[tag.toUpperCase()];
  if (headingReStr) {
    // 1. Raw Markdown fenced block (### Heading + ```plaintext ... ```)
    const mdRe = new RegExp(`#{1,4}\\s*(?:${headingReStr})[^\\n]*\\n+(?:\\s*\`\`\`(?:plaintext|text|md)?\\s*\\n([\\s\\S]*?)\\n\\s*\`\`\`)`, 'i');
    const mdVal = cleanBlockValue(raw.match(mdRe)?.[1]);
    if (mdVal && mdVal !== '—' && mdVal !== '-') return mdVal;

    // 2. Rendered Gemini DOM innerText (no ### and no backticks: "Heading\nPlaintext\n<body>")
    const renderedRe = new RegExp(
      `(?:^|\\n)\\s*(?:#{1,4}\\s*)?(?:${headingReStr})[^\\n]*\\n+(?:\\s*(?:plaintext|text|markdown)\\s*\\n+)([\\s\\S]*?)(?=\\n+\\s*(?:#{1,4}\\s*)?(?:Prompt\\s+do\\s+Lyria|Lyria\\s*3\\.5|Voiceover\\s+Script|Lektor|YouTube\\s+Shorts|YT\\s+Caption|TikTok|Instagram\\s+Reels|IG\\s+Caption|===)\\b|$)`,
      'i',
    );
    const renderedVal = cleanBlockValue(raw.match(renderedRe)?.[1]);
    if (renderedVal && renderedVal !== '—' && renderedVal !== '-') return renderedVal;
  }
  const re = new RegExp(`\\[${tag}\\]\\s*([\\s\\S]*?)\\s*\\[\\/${tag}\\]`, 'i');
  return cleanBlockValue(raw.match(re)?.[1]);
}

export function parseSocialCaptionsFromText(
  raw: string,
  config: GeminiStudioConfig,
): GeminiSocialCaptions {
  const fallbackCta = config.cta === 'DEMO'
    ? 'Comment DEMO to try NEXUS!'
    : config.cta === 'FEEDBACK'
      ? 'Drop your feedback below!'
      : config.cta === 'CONTRIBUTORS'
        ? 'Join NEXUS contributors on GitHub!'
        : 'Try NEXUS today — link in bio!';
  const dayTag = config.source === 'plan_90' && config.day ? `Day ${config.day} · ` : '';

  return {
    youtube: extractTaggedBlock(raw, 'YT_CAPTION')
      ?? `${dayTag}${config.topic}\n\n${fallbackCta}\n#NEXUS #AI #Automation #Shorts`,
    tiktok: extractTaggedBlock(raw, 'TIKTOK_CAPTION')
      ?? `${dayTag}${config.topic} — ${fallbackCta} #nexus #aiagent #tech`,
    instagram: extractTaggedBlock(raw, 'IG_CAPTION')
      ?? `${dayTag}${config.topic}\n${fallbackCta}\n#NEXUS #AI #Reels #Automation`,
  };
}

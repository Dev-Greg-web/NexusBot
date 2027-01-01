const SITE_FRIENDLY_NAMES: Array<[RegExp, string]> = [
  [/notebooklm\.google\.com/i, 'NotebookLM'],
  [/youtube\.com|youtu\.be/i, 'YouTube'],
  [/labs\.google\/fx\/tools\/flow/i, 'Google Flow'],
  [/mail\.google\.com/i, 'Gmail'],
  [/drive\.google\.com/i, 'Google Drive'],
  [/docs\.google\.com/i, 'Google Docs'],
  [/github\.com/i, 'GitHub'],
  [/chatgpt\.com/i, 'ChatGPT'],
  [/chess\.com/i, 'Chess.com'],
  [/wikipedia\.org/i, 'Wikipedię'],
  [/google\.com/i, 'Google'],
];

export function formatNaturalUrlSummary(rawUrl: string): string {
  const url = String(rawUrl ?? '').trim();
  for (const [re, name] of SITE_FRIENDLY_NAMES) {
    if (re.test(url)) return name;
  }
  try {
    const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return 'stronę';
  }
}

export function formatNaturalHandoffSpoken(prompt: string): string {
  const p = String(prompt ?? '').trim();
  if (!p) return 'Jasne, już się tym zajmuję.';
  const notebookMatch = p.match(/notatnik[a-ząćęłńóśźż]*\s+[„"']?([^.,!?;"'”]{2,40})[”"']?/i);
  if (notebookMatch) {
    return `Jasne, otwieram notatnik ${notebookMatch[1].trim()}.`;
  }
  if (/notebook\s*lm/i.test(p)) return 'Jasne, już otwieram NotebookLM.';
  if (/youtube|yt\b/i.test(p)) return 'Jasne, już otwieram YouTube.';
  return 'Jasne, już się tym zajmuję.';
}

/**
 * Strips URLs, technical IDs (task-..., UUID), Markdown tokens, and robotic
 * orchestrator prefixes before sending text to TTS speech synthesis.
 */
export function sanitizeSpeechText(raw: string): string {
  if (!raw) return '';
  let text = String(raw);
  // Hidden live/tool tags
  text = text
    .replace(/<live_(?:action|handoff)[\s\S]*?(?:<\/live_(?:action|handoff)>|$)/gi, '')
    .replace(/<tool_call[\s\S]*?(?:<\/tool_call>|$)/gi, '')
    .replace(/<[｜|]DSML[｜|][\s\S]*$/gi, '');
  // Rewrite robotic technical prefixes into nothing / natural phrasing
  text = text
    .replace(/\bDelegowano\s+do\s+Orchestratora\s*:\s*\S+/gi, '')
    .replace(/\bPrzekazano\s+zadanie\s+do\s+Orchestratora\s*:\s*\S+/gi, '')
    .replace(/\bOtwarto\s+stron[ęe]\s+w\s+sesji\s+Chrome\s+Nexus\s*:\s*(\S+)/gi, (_m, u: string) => `Otwieram ${formatNaturalUrlSummary(u)}.`)
    .replace(/\bPrzekazałem\s+to\s+zadanie\s+do\s+wykonania\.?/gi, '');
  // Markdown links -> keep visible label only
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gi, '$1');
  // Raw URLs
  text = text.replace(/https?:\/\/\S+/gi, '').replace(/\bwww\.\S+/gi, '');
  // Technical IDs (task-..., UUIDs)
  text = text
    .replace(/\btask-[a-z0-9_-]{4,}\b/gi, '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '');
  // Markdown formatting chars
  text = text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/[_*`#]+/g, '');
  // Collapse whitespace & dangling punctuation
  text = text
    .replace(/\s+:\s*$/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
  return text;
}

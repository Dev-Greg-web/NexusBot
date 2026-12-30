export interface AutoDetectedInput {
  sourceType: 'youtube' | 'url' | 'file' | 'text';
  mimeType?: string;
  badge: string;
}

const EXT_INFO: Record<string, { mimeType: string; badge: string }> = {
  pdf: { mimeType: 'application/pdf', badge: '📄 PDF' },
  docx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    badge: '📝 DOCX',
  },
  pptx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    badge: '📊 PPTX',
  },
  txt: { mimeType: 'text/plain', badge: '📄 TXT' },
  md: { mimeType: 'text/markdown', badge: '📝 MD' },
  png: { mimeType: 'image/png', badge: '🖼 Obraz' },
  jpg: { mimeType: 'image/jpeg', badge: '🖼 Obraz' },
  jpeg: { mimeType: 'image/jpeg', badge: '🖼 Obraz' },
  webp: { mimeType: 'image/webp', badge: '🖼 Obraz' },
  mp3: { mimeType: 'audio/mpeg', badge: '🎧 Audio' },
  wav: { mimeType: 'audio/wav', badge: '🎧 Audio' },
  mp4: { mimeType: 'video/mp4', badge: '🎬 Wideo' },
};

export function autoDetectInput(rawValue: string): AutoDetectedInput | null {
  const val = rawValue.trim();
  if (!val || val.includes('{{')) return null;

  if (/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(val)) {
    return { sourceType: 'youtube', badge: '🎥 YouTube' };
  }
  if (/^https?:\/\//i.test(val)) {
    return { sourceType: 'url', badge: '🌐 Strona WWW' };
  }

  const extMatch = val.match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
  if (extMatch) {
    const ext = extMatch[1].toLowerCase();
    const info = EXT_INFO[ext];
    if (info) {
      return { sourceType: 'file', mimeType: info.mimeType, badge: info.badge };
    }
  }

  return { sourceType: 'text', badge: '📝 Tekst' };
}

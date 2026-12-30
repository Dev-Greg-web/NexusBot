import { apiFetch } from './apiClient.ts';

let activeAudio: HTMLAudioElement | null = null;
let activeUrl: string | null = null;

export function stopLearningTts(): void {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.src = '';
    activeAudio = null;
  }
  if (activeUrl) {
    URL.revokeObjectURL(activeUrl);
    activeUrl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function speakLearningText(text: string, onEnd?: () => void): Promise<void> {
  stopLearningTts();
  const clean = text.trim();
  if (!clean) {
    onEnd?.();
    return;
  }

  try {
    const res = await apiFetch('/api/learning/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean }),
    });
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      activeAudio = audio;
      activeUrl = url;
      audio.onended = () => {
        stopLearningTts();
        onEnd?.();
      };
      audio.onerror = () => {
        stopLearningTts();
        onEnd?.();
      };
      await audio.play();
      return;
    }
  } catch {
    // Fallback to browser Web Speech API below
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = 'pl-PL';
    utter.onend = () => onEnd?.();
    utter.onerror = () => onEnd?.();
    window.speechSynthesis.speak(utter);
    return;
  }
  onEnd?.();
}

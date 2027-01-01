import { useCallback, useRef, useState } from 'react';
import { apiFetch } from '../../utils/apiClient';
import { transcribeWithTinyAsr } from '../../utils/tinyAsrClient';
import { formatUserFriendlyError } from '../../utils/userFriendlyError';
import { fetchVoiceSettings } from '../../utils/voiceSettingsApi';

function downsampleTo16kPcm16(samples: Float32Array, inputRate: number): Int16Array {
  const ratio = inputRate / 16000;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(samples.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, samples[idx]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function useWhisperDictation(onTranscript: (text: string) => void) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startingRef = useRef(false);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const toggle = useCallback(async () => {
    setError(null);
    setStatus(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    if (transcribing || startingRef.current) return;
    startingRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stopTracks();
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (blob.size < 256) return;
        setTranscribing(true);
        try {
          const arrBuf = await blob.arrayBuffer();
          const audioCtx = new AudioContext();
          let channel: Float32Array;
          let sampleRate: number;
          try {
            const decoded = await audioCtx.decodeAudioData(arrBuf);
            channel = new Float32Array(decoded.getChannelData(0));
            sampleRate = decoded.sampleRate;
          } finally {
            await audioCtx.close().catch(() => {});
          }

          const voiceCfg = await fetchVoiceSettings().catch(() => null);
          const engine = voiceCfg?.settings.effectiveEngine ?? 'tinyasr';

          if (engine === 'tinyasr' && voiceCfg) {
            const text = await transcribeWithTinyAsr({
              samples: channel,
              sampleRate,
              languageMode: voiceCfg.settings.sttLanguage,
              packs: voiceCfg.packs,
              wasmUrl: voiceCfg.wasmUrl,
              vadUrl: voiceCfg.vadUrl,
              vadEnabled: voiceCfg.settings.vadEnabled,
              onStatus: (msg) => setStatus(msg),
            });
            if (text.trim()) {
              onTranscript(text.trim());
            } else {
              setStatus('Nie wykryto mowy w nagraniu.');
            }
            return;
          }

          setStatus('Transkrybuję lokalnie (Whisper.cpp)…');
          const pcm16 = downsampleTo16kPcm16(channel, sampleRate);
          const pcm16Base64 = int16ToBase64(pcm16);
          const lang = voiceCfg?.settings.sttLanguage === 'en' ? 'en' : 'pl';
          const res = await apiFetch('/api/live/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pcm16Base64, language: lang }),
          });
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean; text?: string; error?: string };
          if (res.ok && data.ok && data.text?.trim()) {
            onTranscript(data.text.trim());
          } else {
            setError(formatUserFriendlyError(data.error || 'Whisper lokalny nie jest gotowy lub nie rozpoznał mowy.'));
          }
        } catch (err) {
          setError(formatUserFriendlyError(err instanceof Error ? err.message : 'Błąd transkrypcji audio.'));
        } finally {
          setTranscribing(false);
          setStatus(null);
        }
      };
      rec.start();
      setRecording(true);
    } catch (err) {
      stopTracks();
      setError(formatUserFriendlyError(err instanceof Error ? err.message : 'Brak dostępu do mikrofonu.'));
    } finally {
      startingRef.current = false;
    }
  }, [recording, transcribing, onTranscript]);

  return { recording, transcribing, status, error, toggle, clearError: () => setError(null) };
}

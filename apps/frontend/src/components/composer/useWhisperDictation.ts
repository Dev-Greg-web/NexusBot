import { useCallback, useRef, useState } from 'react';
import { apiFetch } from '../../utils/apiClient';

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
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const toggle = useCallback(async () => {
    setError(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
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
          const decoded = await audioCtx.decodeAudioData(arrBuf);
          const channel = decoded.getChannelData(0);
          const pcm16 = downsampleTo16kPcm16(channel, decoded.sampleRate);
          await audioCtx.close();
          const pcm16Base64 = int16ToBase64(pcm16);
          const res = await apiFetch('/api/live/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pcm16Base64, language: 'pl' }),
          });
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean; text?: string; error?: string };
          if (res.ok && data.ok && data.text?.trim()) {
            onTranscript(data.text.trim());
          } else {
            setError(data.error || 'Whisper lokalny nie jest gotowy lub nie rozpoznał mowy.');
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Błąd transkrypcji audio.');
        } finally {
          setTranscribing(false);
        }
      };
      rec.start();
      setRecording(true);
    } catch (err) {
      stopTracks();
      setError(err instanceof Error ? err.message : 'Brak dostępu do mikrofonu.');
    }
  }, [recording, onTranscript]);

  return { recording, transcribing, error, toggle, clearError: () => setError(null) };
}

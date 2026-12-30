import { useCallback, useRef, useState } from 'react';
import {
  cancelMotionJobApi,
  startMotionStudioStreamApi,
  type MotionGeneratePayload,
  type MotionJobSnapshot,
} from '../utils/motionStudioApi';

export function useMotionStudioJob(opts: {
  onComplete?: (snapshot: MotionJobSnapshot) => void;
} = {}) {
  const [job, setJob] = useState<MotionJobSnapshot | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onCompleteRef = useRef(opts.onComplete);
  onCompleteRef.current = opts.onComplete;

  const startJob = useCallback((payload: MotionGeneratePayload) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const placeholder: MotionJobSnapshot = {
      id: 'pending',
      prompt: payload.prompt,
      stage: 'writing_scene',
      detail: 'Łączę z Motion Studio…',
      visionIteration: 0,
      maxVisionIterations: payload.maxVisionIterations ?? 3,
      compileAttempt: 0,
      modelId: payload.modelId ?? 'gemini-4-neon',
      effort: payload.effort ?? 'high',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setJob(placeholder);

    void startMotionStudioStreamApi(
      payload,
      (snap) => setJob(snap),
      ctrl.signal,
    )
      .then((result) => {
        setJob((prev) => {
          const base = prev ?? placeholder;
          const next: MotionJobSnapshot = {
            ...base,
            stage: result.ok ? 'done' : 'failed',
            detail: result.ok ? 'Gotowe w Media Vault' : (result.error ?? 'Nieznany błąd renderu.'),
            result,
            error: result.ok ? undefined : result.error,
            updatedAt: new Date().toISOString(),
          };
          if (result.ok) onCompleteRef.current?.(next);
          return next;
        });
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : String(err);
        setJob((prev) => (prev ? { ...prev, stage: 'failed', detail: msg, error: msg } : null));
      });
  }, []);

  const cancelJob = useCallback(() => {
    abortRef.current?.abort();
    setJob((prev) => {
      if (prev?.id && prev.id !== 'pending') {
        void cancelMotionJobApi(prev.id).catch(() => {});
      }
      return prev ? { ...prev, stage: 'failed', detail: 'Anulowano przez użytkownika.', error: 'Cancelled' } : null;
    });
  }, []);

  const dismissJob = useCallback(() => {
    setJob(null);
  }, []);

  return { job, startJob, cancelJob, dismissJob };
}

/**
 * Prevents degraded UIA/MSAA read_screen output and unscoped whole-desktop OCR
 * from being reported as `verified: true`.
 */

export interface ObservationVerification {
  verified: boolean;
  degraded: boolean;
  warning?: string;
}

export function evaluateObservationVerification(
  toolName: string,
  args: Record<string, unknown>,
  outputText: string,
  isError: boolean,
): ObservationVerification {
  if (isError) return { verified: false, degraded: false };

  if (toolName === 'computer_read_screen') {
    try {
      const parsed = JSON.parse(outputText) as { degraded?: unknown; backend?: unknown; elementsScanned?: unknown };
      if (parsed.degraded === true) {
        const backend = typeof parsed.backend === 'string' ? parsed.backend : 'ocr';
        return {
          verified: false,
          degraded: true,
          warning: `OBSERVATION_DEGRADED: UIA/MSAA tree unavailable; computer_read_screen fell back to "${backend}". Treat content as unverified until confirmed via window-scoped screenshot/OCR.`,
        };
      }
    } catch {
      // Non-JSON output cannot be confirmed as structured UIA verification.
      return { verified: false, degraded: false };
    }
    return { verified: true, degraded: false };
  }

  if (toolName === 'computer_ocr') {
    const hasRegion = typeof args.region === 'string' && args.region.trim().length > 0;
    const isLanguagesQuery = args.languages === true;
    if (isLanguagesQuery) return { verified: true, degraded: false };
    if (!hasRegion) {
      return {
        verified: false,
        degraded: true,
        warning: 'OCR_UNSCOPED: whole-desktop OCR is ambiguous and NOT proof of target window content. Pass region="x,y,w,h" from computer_windows.',
      };
    }
    try {
      const parsed = JSON.parse(outputText) as { text?: unknown };
      const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
      if (!text) {
        return {
          verified: false,
          degraded: true,
          warning: 'OCR_EMPTY: region OCR returned empty text; content not verified.',
        };
      }
    } catch {
      return { verified: false, degraded: true };
    }
    return { verified: true, degraded: false };
  }

  return { verified: true, degraded: false };
}

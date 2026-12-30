import type { ProviderId } from '../../shared/contracts/types.ts';
import type { LiveSessionConfig } from './liveTypes.ts';

export const GEMINI_LIVE_WARNING_TEXT =
  'UWAGA: Gemini Live może generować koszty na kontach z włączonym rozliczaniem (brak nagłówka wymuszającego Free Tier). ' +
  'Na darmowym tierze Google dane audio/wideo mogą być używane do ulepszania produktów Google. ' +
  'Włączenie wymaga jawnego opt-in oraz aktywnego limitu czasu i kosztów sesji.';

export type LiveCostBlockCode =
  | 'FREE_ONLY_UNKNOWN_PRICE'
  | 'FREE_ONLY_PAID_BLOCKED'
  | 'FREE_ONLY_GEMINI_LIVE_BLOCKED'
  | 'HYBRID_OPT_IN_REQUIRED'
  | 'HYBRID_UNMEASURABLE_COST'
  | 'PAID_API_DISABLED'
  | 'UNKNOWN_PRICE_BLOCKED'
  | 'SPEND_LIMIT_EXCEEDED';

export interface LiveCostCheckInput {
  config: LiveSessionConfig;
  provider: ProviderId;
  modelId: string;
  pricingInput: number | null;
  pricingOutput: number | null;
  isFree: boolean;
  currentSessionSpendUsd: number;
  isRealtime?: boolean;
  hasMeasurableCap?: boolean;
}

export interface LiveCostCheckResult {
  allowed: boolean;
  code?: LiveCostBlockCode;
  reason?: string;
}

export function isVerifiedFreeModel(meta: {
  pricingInput: number | null;
  pricingOutput: number | null;
  isFree: boolean;
}): boolean {
  return (
    meta.isFree === true
    && typeof meta.pricingInput === 'number'
    && Number.isFinite(meta.pricingInput)
    && meta.pricingInput === 0
    && typeof meta.pricingOutput === 'number'
    && Number.isFinite(meta.pricingOutput)
    && meta.pricingOutput === 0
  );
}

export function hasKnownNumericPrice(meta: {
  pricingInput: number | null;
  pricingOutput: number | null;
}): boolean {
  return (
    typeof meta.pricingInput === 'number'
    && Number.isFinite(meta.pricingInput)
    && meta.pricingInput >= 0
    && typeof meta.pricingOutput === 'number'
    && Number.isFinite(meta.pricingOutput)
    && meta.pricingOutput >= 0
  );
}

export function evaluateLiveModelAccess(input: LiveCostCheckInput): LiveCostCheckResult {
  const { config, provider, modelId, pricingInput, pricingOutput, isFree, currentSessionSpendUsd } = input;
  const isGeminiLive = Boolean(input.isRealtime && provider === 'gemini') || (provider === 'gemini' && /live/i.test(modelId));
  const verifiedFree = isVerifiedFreeModel({ pricingInput, pricingOutput, isFree });
  const knownPrice = hasKnownNumericPrice({ pricingInput, pricingOutput });

  // G.2: Gemini Live is ALWAYS blocked in FREE_ONLY regardless of any other flag.
  if (config.costPolicyMode === 'FREE_ONLY') {
    if (isGeminiLive) {
      return {
        allowed: false,
        code: 'FREE_ONLY_GEMINI_LIVE_BLOCKED',
        reason: 'Gemini Live jest całkowicie zablokowany w trybie FREE_ONLY (nie można zagwarantować zerowego kosztu).',
      };
    }
    if (!knownPrice) {
      return {
        allowed: false,
        code: 'FREE_ONLY_UNKNOWN_PRICE',
        reason: `Model "${provider}/${modelId}" ma nieznaną cenę — zablokowany w trybie FREE_ONLY.`,
      };
    }
    if (!verifiedFree) {
      return {
        allowed: false,
        code: 'FREE_ONLY_PAID_BLOCKED',
        reason: `Model "${provider}/${modelId}" jest płatny — zablokowany w trybie FREE_ONLY (brak płatnego fallbacku).`,
      };
    }
    return { allowed: true };
  }

  // Verified free non-realtime models are allowed in HYBRID and PAID_ALLOWED.
  if (verifiedFree && !isGeminiLive) {
    return { allowed: true };
  }

  // Paid / Gemini Live paths require explicit paidApiEnabled.
  if (!config.paidApiEnabled) {
    return {
      allowed: false,
      code: 'PAID_API_DISABLED',
      reason: `Płatny provider "${provider}/${modelId}" jest zablokowany (paidApiEnabled = false).`,
    };
  }

  if (isGeminiLive) {
    if (!config.geminiLiveOptIn || !config.geminiLiveWarningAccepted) {
      return {
        allowed: false,
        code: 'HYBRID_OPT_IN_REQUIRED',
        reason: GEMINI_LIVE_WARNING_TEXT,
      };
    }
    const hasDurationCap = Number.isFinite(config.geminiMaxDurationSec) && config.geminiMaxDurationSec > 0;
    const hasSpendCap = Number.isFinite(config.sessionSpendLimitUsd) && config.sessionSpendLimitUsd > 0;
    if (!hasDurationCap || !hasSpendCap) {
      return {
        allowed: false,
        code: 'HYBRID_UNMEASURABLE_COST',
        reason: 'Gemini Live wymaga jawnego limitu czasu (geminiMaxDurationSec > 0) oraz limitu kosztów sesji (sessionSpendLimitUsd > 0).',
      };
    }
    if (currentSessionSpendUsd >= config.sessionSpendLimitUsd) {
      return {
        allowed: false,
        code: 'SPEND_LIMIT_EXCEEDED',
        reason: `Osiągnięto limit kosztów sesji Live ($${config.sessionSpendLimitUsd.toFixed(2)}).`,
      };
    }
    return { allowed: true };
  }

  // Non-realtime paid models require known pricing AND measurable cap.
  if (!knownPrice) {
    return {
      allowed: false,
      code: config.costPolicyMode === 'HYBRID' ? 'HYBRID_UNMEASURABLE_COST' : 'UNKNOWN_PRICE_BLOCKED',
      reason: `Nie można zweryfikować kosztu modelu "${provider}/${modelId}" — zablokowany.`,
    };
  }

  const hasCap = input.hasMeasurableCap !== false && Number.isFinite(config.sessionSpendLimitUsd) && config.sessionSpendLimitUsd > 0;
  if (!hasCap) {
    return {
      allowed: false,
      code: 'HYBRID_UNMEASURABLE_COST',
      reason: `Model "${provider}/${modelId}" wymaga ustawienia sessionSpendLimitUsd > 0.`,
    };
  }

  if (currentSessionSpendUsd >= config.sessionSpendLimitUsd) {
    return {
      allowed: false,
      code: 'SPEND_LIMIT_EXCEEDED',
      reason: `Osiągnięto limit kosztów sesji Live ($${config.sessionSpendLimitUsd.toFixed(2)}).`,
    };
  }

  return { allowed: true };
}

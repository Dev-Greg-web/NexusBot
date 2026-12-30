export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'antigravity' | 'ollama';
export type SecretProviderId = 'gemini' | 'groq' | 'openrouter';

export type ConnectionState = 'connected' | 'not_connected' | 'error';

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  authMethod: string;
  status: ConnectionState;
  configured: boolean;
  source: 'vault' | 'env' | 'cli' | 'none';
  last4?: string;
  message?: string;
  modelCount?: number;
}

export interface TestConnectionResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  modelCount?: number;
  label?: string;
  limitRemaining?: number | null;
}

export interface CatalogModel {
  provider: ProviderId;
  id: string;
  displayName: string;
  pricingInput: number | null;
  pricingOutput: number | null;
  isFree: boolean;
  available: boolean;
  supportsStreaming: boolean;
  contextLength?: number;
  capabilities: string[];
  inputModalities?: string[];
  outputModalities?: string[];
  supportedGenerationMethods?: string[];
}

import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getConnectorSecret, setConnectorSecret } from '../../../shared/security/secrets.ts';

const TELEGRAM_SECRET_NS = 'telegram-bot';
const TELEGRAM_TOKEN_KEY = 'bot_token';
const PAIRING_TTL_MS = 10 * 60_000;
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface TelegramConfig {
  enabled: boolean;
  allowedChatId: string | null;
  botUsername: string | null;
  notifyBriefings: boolean;
  notifyApprovals: boolean;
  defaultAgentId: string;
}

export interface TelegramStatus extends TelegramConfig {
  configured: boolean;
  last4: string | null;
  activePairingExpiresAt: string | null;
}

const DEFAULT_CONFIG: TelegramConfig = {
  enabled: false,
  allowedChatId: null,
  botUsername: null,
  notifyBriefings: true,
  notifyApprovals: true,
  defaultAgentId: 'nexus-orchestrator',
};

let activePairing: { code: string; expiresAt: number } | null = null;

function getDataDir(): string {
  return process.env.NEXUS_DATA_DIR?.trim() || resolve(process.cwd(), 'data');
}

function getConfigPath(): string {
  return join(getDataDir(), 'telegram-config.json');
}

export function getTelegramBotToken(): string | null {
  const vaultToken = getConnectorSecret(TELEGRAM_SECRET_NS, TELEGRAM_TOKEN_KEY)?.trim();
  if (vaultToken) return vaultToken;
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  return envToken || null;
}

export function saveTelegramBotToken(token: string): void {
  setConnectorSecret(TELEGRAM_SECRET_NS, TELEGRAM_TOKEN_KEY, token.trim());
}

export function getTelegramConfig(): TelegramConfig {
  let stored: Partial<TelegramConfig> = {};
  try {
    const p = getConfigPath();
    if (existsSync(p)) {
      stored = JSON.parse(readFileSync(p, 'utf8')) as Partial<TelegramConfig>;
    }
  } catch {
    stored = {};
  }
  const envChatId = process.env.TELEGRAM_ALLOWED_CHAT_ID?.trim() || null;
  return {
    enabled: Boolean(stored.enabled ?? DEFAULT_CONFIG.enabled),
    allowedChatId: (typeof stored.allowedChatId === 'string' && stored.allowedChatId.trim())
      ? stored.allowedChatId.trim()
      : envChatId,
    botUsername: typeof stored.botUsername === 'string' && stored.botUsername.trim()
      ? stored.botUsername.trim().replace(/^@/, '')
      : null,
    notifyBriefings: stored.notifyBriefings !== false,
    notifyApprovals: stored.notifyApprovals !== false,
    defaultAgentId: typeof stored.defaultAgentId === 'string' && stored.defaultAgentId.trim()
      ? stored.defaultAgentId.trim()
      : DEFAULT_CONFIG.defaultAgentId,
  };
}

export function saveTelegramConfig(patch: Partial<TelegramConfig>): TelegramConfig {
  const current = getTelegramConfig();
  const next: TelegramConfig = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    allowedChatId: patch.allowedChatId !== undefined
      ? (patch.allowedChatId?.trim() || null)
      : current.allowedChatId,
    botUsername: patch.botUsername !== undefined
      ? (patch.botUsername?.trim().replace(/^@/, '') || null)
      : current.botUsername,
    notifyBriefings: typeof patch.notifyBriefings === 'boolean' ? patch.notifyBriefings : current.notifyBriefings,
    notifyApprovals: typeof patch.notifyApprovals === 'boolean' ? patch.notifyApprovals : current.notifyApprovals,
    defaultAgentId: typeof patch.defaultAgentId === 'string' && patch.defaultAgentId.trim()
      ? patch.defaultAgentId.trim()
      : current.defaultAgentId,
  };
  const dir = getDataDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function getTelegramStatus(): TelegramStatus {
  const cfg = getTelegramConfig();
  const token = getTelegramBotToken();
  const now = Date.now();
  const validPairing = activePairing && activePairing.expiresAt > now ? activePairing : null;
  return {
    ...cfg,
    configured: Boolean(token),
    last4: token && token.length >= 4 ? token.slice(-4) : null,
    activePairingExpiresAt: validPairing ? new Date(validPairing.expiresAt).toISOString() : null,
  };
}

export function createTelegramPairingCode(): { code: string; expiresAt: string } {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += PAIRING_ALPHABET[randomInt(0, PAIRING_ALPHABET.length)];
  }
  const expiresAt = Date.now() + PAIRING_TTL_MS;
  activePairing = { code, expiresAt };
  return { code, expiresAt: new Date(expiresAt).toISOString() };
}

export function verifyAndConsumePairingCode(candidate: string): boolean {
  if (!activePairing) return false;
  if (Date.now() > activePairing.expiresAt) {
    activePairing = null;
    return false;
  }
  if (candidate.trim().toUpperCase() !== activePairing.code) return false;
  activePairing = null;
  return true;
}

export function clearPairingCodeForTests(): void {
  activePairing = null;
}

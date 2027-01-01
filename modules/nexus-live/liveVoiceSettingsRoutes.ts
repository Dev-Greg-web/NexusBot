import type { IncomingMessage, ServerResponse } from 'node:http';
import { getLocalTinyAsrPackStatus, getTinyAsrManifest, getVoiceSettings, updateVoiceSettings, type VoiceSettings } from './tinyAsrStt.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleLiveVoiceSettingsRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (method === 'GET' && pathname === '/api/live/voice-settings') {
    const manifest = getTinyAsrManifest();
    sendJson(res, 200, {
      settings: getVoiceSettings(),
      packs: getLocalTinyAsrPackStatus(),
      wasmUrl: manifest.wasmUrl,
      vadUrl: manifest.vadUrl,
    });
    return true;
  }

  if (method === 'PUT' && pathname === '/api/live/voice-settings') {
    const body = await readJsonBody(req);
    const settings = updateVoiceSettings(body as Partial<VoiceSettings>);
    const manifest = getTinyAsrManifest();
    sendJson(res, 200, {
      settings,
      packs: getLocalTinyAsrPackStatus(),
      wasmUrl: manifest.wasmUrl,
      vadUrl: manifest.vadUrl,
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/live/tinyasr/manifest') {
    sendJson(res, 200, {
      manifest: getTinyAsrManifest(),
      packs: getLocalTinyAsrPackStatus(),
    });
    return true;
  }

  return false;
}

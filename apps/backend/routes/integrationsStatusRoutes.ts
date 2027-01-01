import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { notebookLmMcpClient } from '../../../modules/integrations/notebooklm/notebooklmMcpClient.ts';
import { getGoogleFlowStatus } from '../../../modules/integrations/google-flow/googleFlowService.ts';
import { ComfyUiClient } from '../../../modules/media/generation/comfyuiClient.ts';
import { resolveNotebookLmOfficialEndpoint } from '../../../modules/integrations/mcp/mcpConfig.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { handleIntegrationsRoutes } from './integrationsRoutes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleIntegrationsStatusRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (await handleIntegrationsRoutes(method, pathname, req, res, sendJson, readJsonBody)) return true;
  if (method !== 'GET' || (pathname !== '/api/integrations/media-status' && pathname !== '/api/mcp/status')) return false;

  if (getRuntimeConfig().isCloud) {
    sendJson(
      res,
      200,
      unavailableInCloudPayload(
        'mcp_local_servers',
        'Lokalne serwery MCP (NotebookLM, Google Flow, ComfyUI) są niedostępne w trybie chmurowym.',
      ),
    );
    return true;
  }

  const comfy = new ComfyUiClient();
  const comfyStats = await comfy.getSystemStats(1500);
  const workflowsDir = path.resolve(process.cwd(), 'workflows', 'comfyui');

  sendJson(res, 200, {
    notebooklm: {
      ...notebookLmMcpClient.getConfigStatus(),
      officialEndpointConfigured: Boolean(resolveNotebookLmOfficialEndpoint()),
    },
    googleFlow: getGoogleFlowStatus(),
    comfyui: {
      reachable: comfyStats.reachable,
      url: comfyStats.url,
      imageWorkflowReady: existsSync(path.join(workflowsDir, 'default_image_gen.json')),
      videoWorkflowReady: existsSync(path.join(workflowsDir, 'default_video_gen.json')),
    },
  });
  return true;
}

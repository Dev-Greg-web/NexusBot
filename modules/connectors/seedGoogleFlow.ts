import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ConnectorRepository } from './connectorRepo.ts';

export function ensureGoogleFlowConnector(db: DatabaseSync): void {
  const repo = new ConnectorRepository(db);
  const existing = repo.getById('google-flow');
  if (existing) return;

  const flowScriptPath = path.resolve(process.cwd(), 'google-flow-kit', 'tools', 'mcp_server.py');

  repo.create({
    id: 'google-flow',
    name: 'Google Flow Studio',
    description: 'Generowanie darmowych grafik Nano Banana ($0) oraz wideo Omni Flash / Veo 3.1 przez lokalną sesję Flow.',
    kind: 'mcp_stdio',
    enabled: true,
    requireApproval: false,
    config: {
      command: resolvePythonBin(),
      args: [flowScriptPath],
    },
    allowedAgents: [],
  });
}

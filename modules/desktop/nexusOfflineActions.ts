import { spawnSync } from 'node:child_process';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { emitTransientEvent } from '../../shared/event-hub/eventHub.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { cancelOrchestratorTasks } from '../nexus-live/liveCancelTasks.ts';
import {
  offlineCloudUnavailable,
  offlineError,
  offlineFact,
  offlineOk,
  type OfflineActionResult,
} from './offlineActionResult.ts';

export type NexusViewKey =
  | 'app_studio'
  | 'video_studio'
  | 'media_vault'
  | 'missions'
  | 'workflows'
  | 'settings';

const VIEW_MATCHERS: Array<{ view: NexusViewKey; re: RegExp }> = [
  { view: 'app_studio', re: /^(?:otw[óo]rz|poka[żz]|przejd[źz]\s+do)\s+app\s*studio$/i },
  { view: 'video_studio', re: /^(?:otw[óo]rz|poka[żz]|przejd[źz]\s+do)\s+video\s*studio$/i },
  { view: 'media_vault', re: /^(?:otw[óo]rz|poka[żz]|przejd[źz]\s+do)\s+media\s*vault$/i },
  { view: 'missions', re: /^(?:otw[óo]rz|poka[żz]|przejd[źz]\s+do)\s+misje$/i },
  { view: 'workflows', re: /^(?:otw[óo]rz|poka[żz]|przejd[źz]\s+do)\s+workflow(?:y|s)?$/i },
  { view: 'settings', re: /^(?:otw[óo]rz|poka[żz]|przejd[źz]\s+do)\s+ustawienia(?:\s+nexus)?$/i },
];

export function matchNexusOfflineCommand(rawText: string): OfflineActionResult | null {
  const started = performance.now();
  const t = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (!t) return null;

  // Emergency stop / cancel tasks
  if (/^(?:stop|emergency\s+stop|zatrzymaj\s+wszystko)$/i.test(t)) {
    try {
      killSwitch.activate('Użytkownik wydał komendę głosową Stop.');
    } catch { /* fallback below */ }
    return offlineOk('nexus:emergency_stop', performance.now() - started);
  }
  if (/^(?:anuluj\s+wszystko|anuluj\s+zadania|cancel\s+tasks)$/i.test(t)) {
    try {
      cancelOrchestratorTasks({});
    } catch { /* ignore */ }
    return offlineOk('nexus:cancel_tasks', performance.now() - started);
  }

  // NEXUS view navigation (Event Hub SSE)
  for (const vm of VIEW_MATCHERS) {
    if (vm.re.test(t)) {
      try {
        emitTransientEvent({
          type: 'notification.created',
          notification: {
            id: `nav_${Date.now()}`,
            title: 'nexus:navigate',
            body: vm.view,
            level: 'info',
            read: true,
            createdAt: new Date().toISOString(),
          },
        } as never);
      } catch { /* ignore if hub uninitialized */ }
      return offlineOk(`nexus:open_view:${vm.view}`, performance.now() - started, { data: { view: vm.view } });
    }
  }

  // Git status -sb
  if (/^(?:status\s+gita|git\s+status|stan\s+gita)$/i.test(t)) {
    if (getRuntimeConfig().isCloud) {
      return offlineCloudUnavailable('nexus:git_status', performance.now() - started);
    }
    const r = spawnSync('git', ['status', '-sb'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    if (r.status !== 0) {
      return offlineError('nexus:git_status', 'ACTION_FAILED', 'nie udało się odczytać statusu Gita', performance.now() - started);
    }
    const lines = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    const branch = lines[0]?.replace(/^##\s*/, '') || 'nieznany';
    const changed = Math.max(0, lines.length - 1);
    return offlineFact('nexus:git_status', `Git: ${branch}, zmian: ${changed}.`, performance.now() - started, { branch, changed });
  }

  return null;
}

import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { appLifecycleManager } from '../../computer-use/appLifecycleManager.ts';
import type { ComputerToolResult } from '../../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { probeMediaFile, verifyRenderedVideo } from './mediaProbe.ts';
import { launchResolveIfNeeded, runResolveBridge } from './resolveBridge.ts';
import { discoverVideoEnvironment, getInstalledResolveVersion, isResolveProcessRunning, probeLiveResolveConnection } from './resolveDiscovery.ts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getVideoEditingCapabilitySnapshot() {
  const env = discoverVideoEnvironment();
  return {
    available: env.mediaToolsAvailable || env.resolveInstalled,
    ffmpegAvailable: Boolean(env.ffmpegPath),
    ffprobeAvailable: Boolean(env.ffprobePath),
    mediaToolsAvailable: env.mediaToolsAvailable,
    detail: env.mediaToolsAvailable
      ? 'ffmpeg & ffprobe detected — media probing, black-frame QA, and preview extraction ready.'
      : 'ffmpeg/ffprobe not found on PATH; install ffmpeg to enable automated media probing and export QA.',
  };
}

export function getDaVinciCapabilitySnapshot() {
  const env = discoverVideoEnvironment();
  const running = env.resolveInstalled ? isResolveProcessRunning() : false;
  const version = env.resolveInstalled ? getInstalledResolveVersion(env.resolveExePath) : null;
  const configured = env.resolveInstalled && env.scriptingAvailable;
  return {
    available: env.resolveInstalled,
    installed: env.resolveInstalled,
    configured,
    connected: false,
    ready: false,
    running,
    version,
    resolveInstalled: env.resolveInstalled,
    scriptingAvailable: env.scriptingAvailable,
    pythonAvailable: Boolean(env.pythonPath),
    capabilityState: env.resolveInstalled ? (configured ? 'CONFIGURED' as const : 'AVAILABLE' as const) : 'UNAVAILABLE' as const,
    detail: !env.resolveInstalled
      ? 'DaVinci Resolve executable not detected.'
      : !running
        ? `DaVinci Resolve${version ? ` ${version}` : ''} is installed (scripting API: ${env.scriptingAvailable ? 'detected' : 'missing'}), but not running. Launch Resolve to connect.`
        : env.scriptingAvailable
          ? `DaVinci Resolve${version ? ` ${version}` : ''} is running; run davinci_probe_environment to verify live scripting connection.`
          : 'DaVinci Resolve is running, but Python scripting module was not found.',
  };
}

export async function executeVideoEditingTool(
  toolName: string,
  args: Record<string, unknown>,
  opts: { approvedDirs: string[]; allowAllUserDirs?: boolean; taskId?: string; signal?: AbortSignal },
): Promise<ComputerToolResult> {
  const started = Date.now();
  const base = { toolName, source: 'local_fs' as const };
  try {
    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) {
      return { ...base, ok: false, status: 'cancelled', text: 'Operation cancelled.', error: 'Aborted', verified: false, durationMs: Date.now() - started };
    }

    if (toolName === 'davinci_probe_environment') {
      const env = discoverVideoEnvironment();
      const live = await probeLiveResolveConnection(opts.signal);
      const connected = Boolean(live.connected);
      return {
        ...base,
        ok: true,
        status: 'verified',
        text: connected
          ? `Connected to ${live.productName ?? 'DaVinci Resolve'} ${live.version ?? ''} (project: ${live.currentProject ?? 'none'}).`
          : `Resolve installed: ${env.resolveInstalled}${live.version ? ` (v${live.version})` : ''}, running: ${Boolean(live.running)}, scripting API: ${env.scriptingAvailable}, connected: false, ready: false.${live.error ? ` ${live.error}` : ''}`,
        raw: { env, live, installed: env.resolveInstalled, running: Boolean(live.running), connected, ready: connected },
        verified: true,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'video_probe_media') {
      const rawPaths = Array.isArray(args.filePaths) ? args.filePaths.filter((p): p is string => typeof p === 'string') : [];
      const results = [];
      for (const rawPath of rawPaths) {
        const canonical = validateApprovedPath(rawPath, opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
        results.push(await probeMediaFile(canonical, opts.signal));
      }
      const ok = results.length > 0 && results.every((r) => r.exists && !r.error);
      return {
        ...base,
        ok,
        status: ok ? 'verified' : 'error',
        text: ok
          ? `Probed ${results.length} media file(s) successfully.`
          : `Media probe issues on ${results.filter((r) => !r.exists || r.error).length}/${results.length} file(s).`,
        raw: { files: results },
        error: ok ? undefined : results.map((r) => r.error).filter(Boolean).join(' | '),
        verified: ok,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'video_plan_edit') {
      const concept = typeof args.concept === 'string' ? args.concept.trim() : '';
      const targetDurationSec = typeof args.targetDurationSec === 'number' ? args.targetDurationSec : 0;
      const scenes = Array.isArray(args.scenes) ? args.scenes as Array<Record<string, unknown>> : [];
      if (!concept || targetDurationSec <= 0 || scenes.length === 0) {
        return { ...base, ok: false, status: 'error', text: 'Invalid edit plan inputs.', error: 'concept, positive targetDurationSec, and non-empty scenes are required.', verified: false, durationMs: Date.now() - started };
      }
      const issues: string[] = [];
      const normalizedScenes: Array<Record<string, unknown>> = [];
      let totalPlannedSec = 0;
      for (let i = 0; i < scenes.length; i++) {
        const s = scenes[i];
        const canonical = validateApprovedPath(String(s.filePath ?? ''), opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
        const probe = await probeMediaFile(canonical, opts.signal);
        if (!probe.exists || probe.error) { issues.push(`Scene ${i + 1}: ${probe.error ?? 'missing file'}`); continue; }
        const startSec = typeof s.startSec === 'number' && s.startSec >= 0 ? s.startSec : 0;
        const maxEnd = probe.durationSec ?? startSec;
        const endSec = typeof s.endSec === 'number' && s.endSec > startSec ? s.endSec : maxEnd;
        if (probe.durationSec !== null && endSec > probe.durationSec + 0.1) {
          issues.push(`Scene ${i + 1}: endSec (${endSec}s) exceeds clip duration (${probe.durationSec}s).`);
        }
        const segDur = Math.max(0, endSec - startSec);
        totalPlannedSec += segDur;
        normalizedScenes.push({ index: i + 1, filePath: canonical, startSec, endSec, durationSec: Number(segDur.toFixed(2)), purpose: String(s.purpose ?? ''), caption: typeof s.caption === 'string' ? s.caption : undefined, transition: typeof s.transition === 'string' ? s.transition : undefined, width: probe.width, height: probe.height, fps: probe.fps });
      }
      const ok = issues.length === 0 && normalizedScenes.length > 0;
      return {
        ...base,
        ok,
        status: ok ? 'verified' : 'error',
        text: ok
          ? `Edit plan validated: ${normalizedScenes.length} scene(s), ~${totalPlannedSec.toFixed(1)}s total (target: ${targetDurationSec}s).`
          : `Edit plan validation failed: ${issues.join(' | ')}`,
        raw: { concept, targetDurationSec, totalPlannedSec: Number(totalPlannedSec.toFixed(2)), scenes: normalizedScenes, issues },
        error: ok ? undefined : issues.join(' | '),
        verified: ok,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'davinci_project_action') {
      if (args.autoLaunch === true) {
        const launch = await launchResolveIfNeeded(opts.taskId, opts.signal);
        if (!launch.ok) return { ...base, ok: false, status: 'error', text: launch.error ?? 'Failed to launch Resolve.', error: launch.error, verified: false, durationMs: Date.now() - started };
        if (launch.launched) {
          return { ...base, ok: false, status: 'executed', text: 'Launched DaVinci Resolve. Wait for startup and retry davinci_project_action once scripting responds.', raw: { launched: true }, verified: false, durationMs: Date.now() - started };
        }
      }
      const res = await runResolveBridge({ op: 'project_action', ...args }, opts.signal);
      return {
        ...base,
        ok: res.ok,
        status: res.blocked ? 'blocked' : res.ok ? 'verified' : 'error',
        text: res.ok ? `DaVinci Resolve project action "${String(args.action)}" succeeded.` : res.error ?? 'Project action failed.',
        raw: res.data,
        error: res.error,
        verified: res.ok,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'davinci_import_media') {
      const rawPaths = Array.isArray(args.filePaths) ? args.filePaths.filter((p): p is string => typeof p === 'string') : [];
      const approved = rawPaths.map((p) => validateApprovedPath(p, opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs }));
      const missing = approved.filter((p) => !existsSync(p));
      if (missing.length > 0) return { ...base, ok: false, status: 'error', text: `Missing file(s): ${missing.join(', ')}`, error: 'One or more source files do not exist.', verified: false, durationMs: Date.now() - started };
      const res = await runResolveBridge({ op: 'import_media', filePaths: approved, binName: args.binName }, opts.signal);
      return {
        ...base,
        ok: res.ok,
        status: res.ok ? 'verified' : 'error',
        text: res.ok ? `Imported ${String(res.data?.importedCount ?? 0)} clip(s) into DaVinci Resolve.` : res.error ?? 'Import failed.',
        raw: res.data,
        error: res.error,
        verified: res.ok,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'davinci_build_timeline') {
      const rawClips = Array.isArray(args.clips) ? args.clips as Array<Record<string, unknown>> : [];
      const clips = rawClips.map((c) => ({ ...c, filePath: validateApprovedPath(String(c.filePath ?? ''), opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs }) }));
      const res = await runResolveBridge({ op: 'build_timeline', timelineName: args.timelineName, clips, markers: args.markers ?? [] }, opts.signal);
      return {
        ...base,
        ok: res.ok,
        status: res.ok ? 'verified' : 'error',
        text: res.ok ? `Built timeline "${String(res.data?.timelineName)}" with ${String(res.data?.appendedClips ?? 0)} clip(s).` : res.error ?? 'Timeline build failed.',
        raw: res.data,
        error: res.error,
        verified: res.ok,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'davinci_render_export') {
      const outputDir = validateApprovedPath(String(args.outputDir ?? ''), opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
      const fileName = path.basename(String(args.fileName ?? 'nexus_export'));
      const startRes = await runResolveBridge({ op: 'render_export', ...args, outputDir, fileName }, opts.signal);
      if (!startRes.ok) return { ...base, ok: false, status: 'error', text: startRes.error ?? 'Render start failed.', error: startRes.error, verified: false, durationMs: Date.now() - started };
      const jobId = String(startRes.data?.jobId ?? '');
      const renderStartedAt = Date.now();
      let consecutivePollFailures = 0;
      for (let i = 0; i < 60; i++) {
        if (killSwitch.isStopped() || opts.signal?.aborted) {
          await runResolveBridge({ op: 'render_status', jobId, stop: true }, undefined, { allowDuringEmergencyStop: true }).catch(() => {});
          return { ...base, ok: false, status: killSwitch.isStopped() ? 'blocked' : 'cancelled', text: 'Render stopped due to cancel/Emergency Stop.', error: 'Render aborted.', verified: false, durationMs: Date.now() - started };
        }
        await sleep(2000);
        const st = await runResolveBridge({ op: 'render_status', jobId }, opts.signal);
        if (!st.ok) {
          consecutivePollFailures += 1;
          if (consecutivePollFailures >= 3) {
            return { ...base, ok: false, status: 'error', text: st.error ?? 'Render status polling failed.', error: `Render polling failed 3 consecutive times: ${st.error ?? 'unknown error'}`, raw: { jobId }, verified: false, durationMs: Date.now() - started };
          }
          continue;
        }
        consecutivePollFailures = 0;
        if (st.data?.rendering === false) {
          const rawStatus = st.data?.status as { JobStatus?: string } | string | undefined;
          const jobStatus = typeof rawStatus === 'string' ? rawStatus : rawStatus?.JobStatus ?? '';
          if (/fail|cancel|error/i.test(jobStatus)) {
            return { ...base, ok: false, status: /cancel/i.test(jobStatus) ? 'cancelled' : 'error', text: `Render ended with status: ${jobStatus}.`, error: `DaVinci Resolve render ${jobStatus}.`, raw: { jobId, renderStatus: st.data?.status }, verified: false, durationMs: Date.now() - started };
          }
          const match = existsSync(outputDir) ? readdirSync(outputDir).find((f) => f.startsWith(fileName)) : undefined;
          const outPath = match ? path.join(outputDir, match) : path.join(outputDir, fileName);
          const isFresh = existsSync(outPath) && statSync(outPath).mtimeMs >= renderStartedAt - 1000;
          if (opts.taskId && isFresh) appLifecycleManager.registerExpectedOutputFile(opts.taskId, outPath);
          return {
            ...base,
            ok: isFresh,
            status: isFresh ? 'executed' : 'error',
            text: isFresh ? `Render finished: ${outPath}. Run video_verify_export for mandatory QA.` : 'Render ended but no fresh output file was found.',
            raw: { jobId, outputPath: outPath, renderStatus: st.data?.status },
            verified: false,
            durationMs: Date.now() - started,
          };
        }
      }
      await runResolveBridge({ op: 'render_status', jobId, stop: true }, undefined, { allowDuringEmergencyStop: true }).catch(() => {});
      return { ...base, ok: false, status: 'error', text: 'Render polling timed out.', error: 'Render timeout (120s).', raw: { jobId }, verified: false, durationMs: Date.now() - started };
    }

    if (toolName === 'video_verify_export') {
      const canonical = validateApprovedPath(String(args.filePath ?? ''), opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
      const qa = await verifyRenderedVideo({
        filePath: canonical,
        expectedMinDurationSec: typeof args.expectedMinDurationSec === 'number' ? args.expectedMinDurationSec : undefined,
        expectedMaxDurationSec: typeof args.expectedMaxDurationSec === 'number' ? args.expectedMaxDurationSec : undefined,
        expectAudio: typeof args.expectAudio === 'boolean' ? args.expectAudio : true,
        signal: opts.signal,
      });
      return {
        ...base,
        ok: qa.verified,
        status: qa.verified ? 'verified' : 'error',
        text: qa.verified
          ? `Video QA passed for ${canonical} (${qa.probe.durationSec}s, ${qa.probe.width}x${qa.probe.height}, ${qa.previewPaths.length} preview frame(s)).`
          : `Video QA failed: ${qa.issues.join(' | ')}`,
        images: qa.previewImages.length > 0 ? qa.previewImages : undefined,
        raw: { checks: qa.checks, probe: qa.probe, isAllBlack: qa.isAllBlack, blackSegments: qa.blackSegments, previewPaths: qa.previewPaths, issues: qa.issues },
        error: qa.verified ? undefined : qa.issues.join(' | '),
        verified: qa.verified,
        durationMs: Date.now() - started,
      };
    }

    return { ...base, ok: false, status: 'error', text: `Unknown video/Resolve tool: ${toolName}`, error: `Unknown tool: ${toolName}`, verified: false, durationMs: Date.now() - started };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ...base, ok: false, status: msg.includes('Emergency Stop') ? 'blocked' : 'error', text: msg, error: msg, verified: false, durationMs: Date.now() - started };
  }
}

export function buildVideoEditingDirective(task: string): string {
  return [
    '## COMPUTERIUS SPECIALIZATION: VIDEO EDITING / DAVINCI RESOLVE',
    'Follow this intelligent editing & mandatory QA workflow:',
    '1. Inspect local environment with `davinci_probe_environment`.',
    '2. Probe every source media file with `video_probe_media` (duration, resolution, FPS, codecs, audio).',
    '3. Validate the structured concept, scene order, trims, captions, music & export spec with `video_plan_edit`.',
    '4. Create/open a project safely via `davinci_project_action` (do NOT overwrite existing projects without consent).',
    '5. Import media with `davinci_import_media` (originals are never modified or deleted).',
    '6. Assemble timeline and markers via `davinci_build_timeline`; use Desktop Control only for GUI-only steps.',
    '7. Export via `davinci_render_export`.',
    '8. MANDATORY QA: run `video_verify_export` on the rendered file (playable, duration, audio, black frames, preview PNGs).',
    '9. Never report completion unless `video_verify_export` returned `verified: true`.',
    `Task: ${task}`,
  ].join('\n');
}

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { spawnDetachedSafe } from '../../computer-use/processSpawn.ts';
import { appLifecycleManager } from '../../computer-use/appLifecycleManager.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { buildResolvePythonEnv, discoverVideoEnvironment, probeLiveResolveConnection } from './resolveDiscovery.ts';

const execFileAsync = promisify(execFile);

export interface ResolveBridgeResponse {
  ok: boolean;
  blocked?: boolean;
  data?: Record<string, unknown>;
  error?: string;
}

const PYTHON_BRIDGE_SCRIPT = `
import json, os, sys
payload = json.loads(os.environ.get("NEXUS_RESOLVE_PAYLOAD", "{}"))
op = payload.get("op", "")
try:
    import DaVinciResolveScript as dvr
    resolve = dvr.scriptapp("Resolve")
    if not resolve:
        print(json.dumps({"ok": False, "error": "DaVinci Resolve is not running or external scripting is disabled."}))
        sys.exit(0)
    pm = resolve.GetProjectManager()
    if op == "project_action":
        action = payload.get("action")
        name = payload.get("projectName", "")
        overwrite = bool(payload.get("overwriteExisting", False))
        existing = pm.GetProjectListInCurrentFolder() or []
        if action == "create":
            if name in existing and not overwrite:
                print(json.dumps({"ok": False, "blocked": True, "error": f"Project '{name}' already exists. Choose a new name or set overwriteExisting: true."}))
                sys.exit(0)
            proj = pm.CreateProject(name) if name not in existing else pm.LoadProject(name)
            if not proj:
                print(json.dumps({"ok": False, "error": f"Failed to create/load project '{name}'."}))
                sys.exit(0)
            if payload.get("fps"): proj.SetSetting("timelineFrameRate", str(payload["fps"]))
            if payload.get("width"): proj.SetSetting("timelineResolutionWidth", str(payload["width"]))
            if payload.get("height"): proj.SetSetting("timelineResolutionHeight", str(payload["height"]))
            pm.SaveProject()
            print(json.dumps({"ok": True, "data": {"projectName": proj.GetName(), "action": action}}))
        elif action == "open":
            proj = pm.LoadProject(name)
            if not proj:
                print(json.dumps({"ok": False, "error": f"Project '{name}' could not be opened."}))
                sys.exit(0)
            print(json.dumps({"ok": True, "data": {"projectName": proj.GetName(), "action": action}}))
        elif action == "save":
            ok = bool(pm.SaveProject())
            proj = pm.GetCurrentProject()
            print(json.dumps({"ok": ok, "data": {"projectName": proj.GetName() if proj else None, "saved": ok}}))
        elif action == "get_settings":
            proj = pm.GetCurrentProject()
            if not proj:
                print(json.dumps({"ok": False, "error": "No active project open."}))
                sys.exit(0)
            print(json.dumps({"ok": True, "data": {"projectName": proj.GetName(), "fps": proj.GetSetting("timelineFrameRate"), "width": proj.GetSetting("timelineResolutionWidth"), "height": proj.GetSetting("timelineResolutionHeight")}}))
        elif action == "set_settings":
            proj = pm.GetCurrentProject()
            if not proj:
                print(json.dumps({"ok": False, "error": "No active project open."}))
                sys.exit(0)
            if payload.get("fps"): proj.SetSetting("timelineFrameRate", str(payload["fps"]))
            if payload.get("width"): proj.SetSetting("timelineResolutionWidth", str(payload["width"]))
            if payload.get("height"): proj.SetSetting("timelineResolutionHeight", str(payload["height"]))
            pm.SaveProject()
            print(json.dumps({"ok": True, "data": {"projectName": proj.GetName(), "updated": True}}))
        else:
            print(json.dumps({"ok": False, "error": f"Unsupported project action: {action}"}))
    elif op == "import_media":
        proj = pm.GetCurrentProject()
        if not proj:
            print(json.dumps({"ok": False, "error": "No active project open."}))
            sys.exit(0)
        mp = proj.GetMediaPool()
        root = mp.GetRootFolder()
        bin_name = payload.get("binName")
        if bin_name:
            target = next((f for f in (root.GetSubFolderList() or []) if f.GetName() == bin_name), None) or mp.AddSubFolder(root, bin_name)
            if target: mp.SetCurrentFolder(target)
        items = mp.ImportMedia(payload.get("filePaths", [])) or []
        pm.SaveProject()
        print(json.dumps({"ok": len(items) > 0, "data": {"importedCount": len(items), "names": [i.GetName() for i in items]}, "error": None if len(items) > 0 else "No clips were imported by DaVinci Resolve."}))
    elif op == "build_timeline":
        proj = pm.GetCurrentProject()
        if not proj:
            print(json.dumps({"ok": False, "error": "No active project open."}))
            sys.exit(0)
        mp = proj.GetMediaPool()
        tname = payload.get("timelineName", "NEXUS Timeline")
        tl = mp.CreateEmptyTimeline(tname)
        if not tl:
            print(json.dumps({"ok": False, "error": f"Failed to create timeline '{tname}'."}))
            sys.exit(0)
        proj.SetCurrentTimeline(tl)
        clips_in = payload.get("clips", [])
        all_items = mp.GetRootFolder().GetClipList() or []
        by_path = {}
        for it in all_items:
            p = it.GetClipProperty("File Path") or ""
            if p: by_path[os.path.normcase(os.path.abspath(p))] = it
        appended = 0
        for c in clips_in:
            fp = os.path.normcase(os.path.abspath(c["filePath"]))
            item = by_path.get(fp)
            if not item:
                imp = mp.ImportMedia([c["filePath"]]) or []
                if imp:
                    item = imp[0]
                    by_path[fp] = item
            if not item:
                continue
            spec = {"mediaPoolItem": item}
            if c.get("startFrame") is not None: spec["startFrame"] = int(c["startFrame"])
            if c.get("endFrame") is not None: spec["endFrame"] = int(c["endFrame"])
            res = mp.AppendToTimeline([spec])
            if res: appended += len(res)
        for m in payload.get("markers", []):
            tl.AddMarker(int(m.get("frame", 0)), m.get("color", "Blue"), m.get("name", "Marker"), m.get("note", ""), 1)
        pm.SaveProject()
        print(json.dumps({"ok": appended > 0, "data": {"timelineName": tl.GetName(), "appendedClips": appended, "startFrame": tl.GetStartFrame(), "endFrame": tl.GetEndFrame()}}))
    elif op == "render_export":
        proj = pm.GetCurrentProject()
        if not proj:
            print(json.dumps({"ok": False, "error": "No active project open."}))
            sys.exit(0)
        if payload.get("presetName"): proj.LoadRenderPreset(payload["presetName"])
        settings = {"TargetDir": payload["outputDir"], "CustomName": payload["fileName"], "SelectAllFrames": True}
        if payload.get("width"): settings["FormatWidth"] = int(payload["width"])
        if payload.get("height"): settings["FormatHeight"] = int(payload["height"])
        if payload.get("fps"): settings["FrameRate"] = float(payload["fps"])
        proj.SetRenderSettings(settings)
        if payload.get("format") and payload.get("codec"):
            proj.SetCurrentRenderFormatAndCodec(payload["format"], payload["codec"])
        job_id = proj.AddRenderJob()
        if not job_id:
            print(json.dumps({"ok": False, "error": "DaVinci Resolve failed to queue render job."}))
            sys.exit(0)
        started = proj.StartRendering(job_id)
        if not started:
            print(json.dumps({"ok": False, "error": "DaVinci Resolve failed to start rendering."}))
            sys.exit(0)
        print(json.dumps({"ok": True, "data": {"jobId": job_id, "outputDir": payload["outputDir"], "fileName": payload["fileName"]}}))
    elif op == "render_status":
        proj = pm.GetCurrentProject()
        if not proj:
            print(json.dumps({"ok": False, "error": "No active project open."}))
            sys.exit(0)
        if payload.get("stop"):
            proj.StopRendering()
            print(json.dumps({"ok": True, "data": {"stopped": True, "rendering": False}}))
        else:
            print(json.dumps({"ok": True, "data": {"rendering": bool(proj.IsRenderingInProgress()), "status": proj.GetRenderJobStatus(payload.get("jobId", ""))}}))
    else:
        print(json.dumps({"ok": False, "error": f"Unknown Resolve operation: {op}"}))
except Exception as e:
    print(json.dumps({"ok": False, "error": str(e)}))
`;

export async function launchResolveIfNeeded(taskId?: string, signal?: AbortSignal): Promise<{ ok: boolean; launched: boolean; error?: string }> {
  const live = await probeLiveResolveConnection(signal);
  if (live.connected) return { ok: true, launched: false };
  const envInfo = discoverVideoEnvironment();
  if (!envInfo.resolveExePath) {
    return { ok: false, launched: false, error: 'DaVinci Resolve executable not found.' };
  }
  if (signal?.aborted) return { ok: false, launched: false, error: 'Aborted before launching DaVinci Resolve.' };
  const preSnap = taskId ? appLifecycleManager.snapshotBeforeLaunch(taskId, envInfo.resolveExePath) : null;
  const launched = spawnDetachedSafe(envInfo.resolveExePath, [], { windowsHide: false });
  if (!launched.ok) return { ok: false, launched: false, error: launched.error };
  if (taskId && preSnap) appLifecycleManager.recordLaunchAfter(taskId, preSnap, envInfo.resolveExePath, JSON.stringify({ pid: launched.pid }));
  return { ok: true, launched: true };
}

export async function runResolveBridge(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
  opts?: { allowDuringEmergencyStop?: boolean },
): Promise<ResolveBridgeResponse> {
  const allowStop = Boolean(opts?.allowDuringEmergencyStop && payload.op === 'render_status' && payload.stop === true);
  if (!allowStop) killSwitch.assertAuthorized();
  const envInfo = discoverVideoEnvironment();
  if (!envInfo.pythonPath || !envInfo.resolveScriptModulePath) {
    return {
      ok: false,
      error: !envInfo.pythonPath
        ? 'Python not found on PATH — required for DaVinci Resolve scripting.'
        : 'DaVinciResolveScript.py module not found.',
    };
  }
  try {
    const { stdout } = await execFileAsync(envInfo.pythonPath, ['-c', PYTHON_BRIDGE_SCRIPT], {
      env: { ...buildResolvePythonEnv(envInfo), NEXUS_RESOLVE_PAYLOAD: JSON.stringify(payload) },
      timeout: 30_000,
      windowsHide: true,
      signal: allowStop ? undefined : signal,
    });
    return JSON.parse(stdout.trim()) as ResolveBridgeResponse;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

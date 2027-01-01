import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { startGeminiWebWorkflowApi, type GeminiStudioConfig, type GeminiWorkflowState, type StudioEngineMode } from '../../utils/geminiStudioApi';
import { startMotionStudioStreamApi, type MotionQualityProfile } from '../../utils/motionStudioApi';
import {
  analyzeMotionReferenceApi, deleteMotionProjectApi, getMotionProjectApi, listMotionProjectsApi, patchMotionSceneApi,
  undoMotionProjectApi, uploadMotionProjectFileApi, type MotionProjectIR, type MotionProjectSummary,
  type MotionRevisionReceipt, type MotionSceneItem, type MotionStyleProfile,
} from '../../utils/motionStudioProjectsApi';
import { GeminiSavedWorkflowsBar } from './GeminiSavedWorkflowsBar';
import { GeminiWebStudioForm } from './GeminiWebStudioForm';
import { GeminiWebWorkflowRunner } from './GeminiWebWorkflowRunner';
import { MotionStudioModal } from './MotionStudioModal';
import { VideoPreviewPlayer } from './VideoPreviewPlayer';
import { VideoProjectsSidebar } from './VideoProjectsSidebar';
import { VideoSceneInspector } from './VideoSceneInspector';
import { VideoSceneTimeline } from './VideoSceneTimeline';

type MobileTab = 'preview' | 'scenes' | 'inspector';

const NodeNLogo = () => (
  <svg viewBox="0 0 28 28" className="h-7 w-7 shrink-0" aria-hidden="true">
    <defs>
      <linearGradient id="nxStudioN" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#2563EB" />
        <stop offset="100%" stopColor="#10B981" />
      </linearGradient>
    </defs>
    <rect width="28" height="28" rx="8" fill="#111A2E" stroke="url(#nxStudioN)" strokeWidth="1.4" />
    <path d="M8.5 20V8L19.5 20V8" fill="none" stroke="url(#nxStudioN)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="8.5" cy="8" r="1.9" fill="#38BDF8" />
    <circle cx="19.5" cy="20" r="1.9" fill="#10B981" />
  </svg>
);

function getStudioBadge(isCloud: boolean, busy: boolean): { label: string; cls: string } {
  if (isCloud) return { label: 'Chmura', cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300' };
  if (busy) return { label: 'Renderuje…', cls: 'border-blue-500/40 bg-blue-500/15 text-blue-300' };
  return { label: 'Gotowy', cls: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300' };
}

export const VideoStudioPanel: React.FC = () => {
  const [engineMode, setEngineMode] = useState<StudioEngineMode>('local_remotion');
  const [projects, setProjects] = useState<MotionProjectSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [project, setProject] = useState<MotionProjectIR | null>(null);
  const [revisions, setRevisions] = useState<MotionRevisionReceipt[]>([]);
  const [styleProfile, setStyleProfile] = useState<MotionStyleProfile | null>(null);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState(0);
  const [dirtySceneIds, setDirtySceneIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [isCloud, setIsCloud] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [uploadedMusicPath, setUploadedMusicPath] = useState<string | null>(null);
  const [uploadedMusicName, setUploadedMusicName] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>('preview');
  const [geminiWorkflow, setGeminiWorkflow] = useState<GeminiWorkflowState | null>(null);

  const loadList = useCallback(async () => {
    const res = await listMotionProjectsApi();
    if (res.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
    setProjects(res.projects);
    setSelectedId((prev) => (prev && res.projects.some((p) => p.projectId === prev) ? prev : res.projects[0]?.projectId ?? null));
  }, []);

  const loadProject = useCallback(async (id: string) => {
    const res = await getMotionProjectApi(id);
    if (res.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
    if (res.ok && res.project) {
      setProject(res.project); setRevisions(res.revisions ?? []);
      setVideoUrl(res.previewUrl ?? null); setDownloadUrl(res.downloadUrl ?? null);
      setSelectedSceneIdx(0); setDirtySceneIds(new Set());
      setUploadedMusicPath(null); setUploadedMusicName(null);
    } else setStatusMsg(res.error ?? 'Nie udało się wczytać projektu.');
  }, []);

  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => { if (selectedId) void loadProject(selectedId); else { setProject(null); setVideoUrl(null); setDownloadUrl(null); } }, [loadProject, selectedId]);

  const handleDeleteProject = async (p: MotionProjectSummary) => {
    if (isCloud || !window.confirm(`Usunąć projekt „${p.title}”?`)) return;
    setBusy(true);
    try {
      const res = await deleteMotionProjectApi(p.projectId);
      if (res.ok) { setStatusMsg(`Usunięto: ${p.title}`); await loadList(); }
      else setStatusMsg(res.error ?? 'Nie udało się usunąć projektu.');
    } finally { setBusy(false); }
  };

  const handleCleanupDuplicates = async () => {
    if (isCloud) return;
    const seen = new Set<string>();
    const dupes = projects.filter((p) => {
      const key = p.title.trim().toLowerCase();
      if (/e2e showcase|warsaw neon flyover/.test(key) && seen.has(key)) return true;
      seen.add(key);
      return false;
    });
    if (dupes.length === 0) { setStatusMsg('Brak duplikatów testowych.'); return; }
    if (!window.confirm(`Usunąć ${dupes.length} duplikat(y) testowe?`)) return;
    setBusy(true);
    try {
      for (const d of dupes) await deleteMotionProjectApi(d.projectId);
      setStatusMsg(`Wyczyszczono ${dupes.length} duplikat(y).`);
      await loadList();
    } finally { setBusy(false); }
  };

  const handlePatchScene = async (sceneId: string, patch: Partial<MotionSceneItem>, summary: string, rerender: boolean) => {
    if (!selectedId) return;
    setBusy(true);
    try {
      const res = await patchMotionSceneApi(selectedId, sceneId, { scene: patch, summary, rerender });
      if (res.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
      if (res.ok && res.project) {
        setProject(res.project);
        if (res.revision) setRevisions((prev) => [...prev, res.revision!]);
        setDirtySceneIds((prev) => new Set(prev).add(sceneId));
        setStatusMsg(rerender ? `Zapisano i zlecono re-render sceny ${sceneId}.` : `Zapisano scenę ${sceneId}.`);
      } else setStatusMsg(res.error ?? 'Błąd zapisu sceny.');
    } finally { setBusy(false); }
  };

  const handleUndo = async (rerender: boolean) => {
    if (!selectedId) return;
    setBusy(true);
    try {
      const res = await undoMotionProjectApi(selectedId, rerender);
      if (res.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
      if (res.ok && res.project) { setProject(res.project); setRevisions((prev) => prev.slice(0, Math.max(0, prev.length - 1))); setStatusMsg(`Cofnięto do rev_${res.restoredRev}.`); }
      else setStatusMsg(res.error ?? 'Brak rewizji do cofnięcia.');
    } finally { setBusy(false); }
  };

  const handleUploadReference = async (file: File) => {
    if (!selectedId) return;
    setBusy(true); setStatusMsg(`Przesyłam referencję ${file.name}…`);
    try {
      const up = await uploadMotionProjectFileApi(selectedId, 'reference', file);
      if (up.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
      if (!up.ok || !up.filePath) { setStatusMsg(up.error ?? 'Błąd uploadu referencji.'); return; }
      const res = await analyzeMotionReferenceApi(selectedId, [up.filePath]);
      if (res.ok && res.styleProfile) { setStyleProfile(res.styleProfile); setStatusMsg('Wygenerowano izolowany ProjectStyleProfile.'); }
      else setStatusMsg(res.error ?? 'Błąd analizy referencji.');
    } finally { setBusy(false); }
  };

  const handleUploadMusic = async (file: File) => {
    if (!selectedId) return;
    setBusy(true); setStatusMsg(`Przesyłam muzykę ${file.name}…`);
    try {
      const up = await uploadMotionProjectFileApi(selectedId, 'music', file);
      if (up.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
      if (up.ok && up.filePath) { setUploadedMusicPath(up.filePath); setUploadedMusicName(up.fileName ?? file.name); setStatusMsg(`Podpięto: ${up.fileName ?? file.name}`); }
      else setStatusMsg(up.error ?? 'Błąd uploadu muzyki.');
    } finally { setBusy(false); }
  };

  const handleExport = async (opts: { profile: MotionQualityProfile }) => {
    if (!project || !selectedId) return;
    setBusy(true); setStatusMsg(`Renderuję ${opts.profile}…`);
    try {
      const r = await startMotionStudioStreamApi(
        { prompt: project.project.title, aspectRatio: project.project.aspect, durationSec: (project.project.durationSec as 6 | 10 | 12 | 15 | 30) || 12,
          fps: project.project.fps, profile: opts.profile, enableSfx: true, projectId: selectedId,
          segmented: opts.profile === 'high_1440p' || opts.profile === 'ultra_4k', musicPath: uploadedMusicPath ?? undefined },
        (snap) => setStatusMsg(`${snap.stage}: ${snap.detail}`),
      );
      if (r.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
      if (r.ok) {
        setDirtySceneIds(new Set());
        if (r.previewUrl) setVideoUrl(r.previewUrl);
        if (r.downloadUrl) setDownloadUrl(r.downloadUrl);
        setStatusMsg(`Wyeksportowano MP4 · ${r.qualityReport ? (r.qualityReport.passed ? 'L2 QA: PASS' : `L2 QA: WARN (${r.qualityReport.issues.length})`) : 'Gotowe'}`);
        void loadList();
      } else setStatusMsg(r.error ?? 'Eksport nie powiódł się.');
    } finally { setBusy(false); }
  };

  const handleStartGeminiWeb = async (cfg: GeminiStudioConfig) => {
    setBusy(true); setStatusMsg('Uruchamiam Gemini Pro Web w Chrome…');
    try {
      const res = await startGeminiWebWorkflowApi(cfg);
      if (res.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
      if (res.ok && res.workflow) { setEngineMode('gemini_web_pro'); setGeminiWorkflow(res.workflow); setStatusMsg(null); }
      else setStatusMsg(res.error ?? 'Nie udało się uruchomić sesji Chrome.');
    } finally { setBusy(false); }
  };

  const badge = getStudioBadge(isCloud, busy);
  const badgeLabel = badge.label;
  const badgeCls = badge.cls;

  return (
    <div className="nx-studio-root flex h-full w-full flex-col overflow-hidden">
      <header className="sticky top-0 z-20 flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] bg-[#0D1321]/95 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <NodeNLogo />
          <div className="flex items-center gap-2">
            <h2 className="text-[14.5px] font-semibold tracking-tight text-slate-100">NEXUS Video Studio</h2>
            <span className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${badgeCls}`}>{badgeLabel}</span>
          </div>
        </div>

        <div className="flex rounded-xl border border-white/[0.08] bg-[#070B14] p-0.5 text-[11.5px]">
          <button type="button" onClick={() => setEngineMode('local_remotion')} className={`rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${engineMode === 'local_remotion' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}>
            Lokalny Remotion
          </button>
          <button type="button" onClick={() => setEngineMode('gemini_web_pro')} className={`rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${engineMode === 'gemini_web_pro' ? 'bg-gradient-to-r from-blue-600 to-emerald-500 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}>
            Gemini Pro Web (0 zł API)
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void loadList()} className="rounded-xl border border-white/[0.1] bg-[#111A2E] p-2 text-slate-300 hover:bg-white/[0.08] cursor-pointer" aria-label="Odśwież projekty">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => setModalOpen(true)} disabled={isCloud} className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-emerald-500 px-3.5 py-2 text-xs font-semibold text-white shadow-lg shadow-blue-950/40 transition hover:brightness-110 disabled:opacity-40 cursor-pointer">
            <Plus className="h-3.5 w-3.5" /> Nowy projekt
          </button>
        </div>
      </header>

      {isCloud && (
        <div className="mx-4 mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          Renderowanie wideo, Chrome CDP i analiza FFmpeg wymagają lokalnej aplikacji NEXUS (Windows).
        </div>
      )}

      {engineMode === 'gemini_web_pro' ? (
        <div className="nx-studio-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <GeminiSavedWorkflowsBar
            activeProjectId={geminiWorkflow?.projectId}
            refreshKey={geminiWorkflow?.updatedAt}
            isCloud={isCloud}
            onResume={(wf) => setGeminiWorkflow(wf)}
            onDeleted={(id) => { if (geminiWorkflow?.projectId === id) setGeminiWorkflow(null); }}
          />
          {geminiWorkflow && (
            <GeminiWebWorkflowRunner workflow={geminiWorkflow} onUpdate={setGeminiWorkflow}
              onCompleted={(done) => { if (done.previewUrl) setVideoUrl(done.previewUrl); if (done.downloadUrl) setDownloadUrl(done.downloadUrl); setSelectedId(done.projectId); void loadList(); }} />
          )}
          <GeminiWebStudioForm busy={busy} isCloud={isCloud} onStart={(cfg) => void handleStartGeminiWeb(cfg)} />
          {statusMsg && <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3.5 py-2 text-xs text-blue-200">{statusMsg}</div>}
        </div>
      ) : (
        <>
          <div className="flex border-b border-white/[0.08] bg-[#0D1321] px-2 lg:hidden">
            {(['scenes', 'preview', 'inspector'] as MobileTab[]).map((t) => (
              <button key={t} type="button" onClick={() => setMobileTab(t)} className={`flex-1 py-2.5 text-xs font-semibold cursor-pointer ${mobileTab === t ? 'border-b-2 border-blue-500 text-blue-300' : 'text-slate-400'}`}>
                {t === 'scenes' ? 'Projekty' : t === 'preview' ? 'Podgląd' : 'Inspektor'}
              </button>
            ))}
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 overflow-hidden p-3.5 lg:grid-cols-[260px_1fr_320px]">
            <VideoProjectsSidebar
              projects={projects}
              selectedId={selectedId}
              busy={busy}
              isCloud={isCloud}
              visible={mobileTab === 'scenes'}
              onSelect={(id) => { setSelectedId(id); setMobileTab('preview'); }}
              onDelete={(p) => void handleDeleteProject(p)}
              onCleanupDuplicates={() => void handleCleanupDuplicates()}
            />
            <main className={`${mobileTab === 'preview' ? 'flex' : 'hidden'} min-w-0 flex-col gap-3 overflow-hidden lg:flex`}>
              <div className="min-h-0 flex-1">
                <VideoPreviewPlayer project={project} videoUrl={videoUrl} downloadUrl={downloadUrl} busy={busy} isCloud={isCloud} onRenderPreview={() => void handleExport({ profile: 'preview_540p' })} />
              </div>
              {project && <VideoSceneTimeline project={project} selectedIndex={selectedSceneIdx} dirtySceneIds={dirtySceneIds} onSelect={setSelectedSceneIdx} />}
            </main>
            <aside className={`${mobileTab === 'inspector' ? 'flex' : 'hidden'} min-h-0 flex-col overflow-hidden lg:flex`}>
              {project ? (
                <VideoSceneInspector project={project} sceneIndex={selectedSceneIdx} revisions={revisions} styleProfile={styleProfile}
                  busy={busy} isCloud={isCloud} exportStatus={statusMsg} uploadedMusicName={uploadedMusicName}
                  onPatchScene={handlePatchScene} onUndo={handleUndo} onUploadReference={handleUploadReference}
                  onUploadMusic={handleUploadMusic} onClearMusic={() => { setUploadedMusicPath(null); setUploadedMusicName(null); }} onExport={handleExport} />
              ) : <div className="rounded-2xl border border-white/[0.08] bg-[#0D1321] p-5 text-center text-xs text-slate-500">Inspektor scen pojawi się po wybraniu projektu.</div>}
            </aside>
          </div>
        </>
      )}

      {modalOpen && (
        <MotionStudioModal onClose={() => setModalOpen(false)}
          onStartGeminiWeb={(cfg) => { setModalOpen(false); void handleStartGeminiWeb(cfg); }}
          onSubmit={(payload) => {
            setBusy(true); setStatusMsg('Tworzę nowy projekt…');
            void startMotionStudioStreamApi(payload, (s) => setStatusMsg(`${s.stage}: ${s.detail}`)).then((r) => {
              setBusy(false);
              if (r.ok && r.projectId) { void loadList(); setSelectedId(r.projectId); if (r.previewUrl) setVideoUrl(r.previewUrl); if (r.downloadUrl) setDownloadUrl(r.downloadUrl); }
            });
          }} />
      )}
    </div>
  );
};

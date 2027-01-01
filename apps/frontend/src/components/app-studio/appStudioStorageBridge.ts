export const MAX_PROJECT_STORAGE_BYTES = 256 * 1024;

export function buildBridgeScript(projectId: string): string {
  const safeId = JSON.stringify(projectId);
  return `<script>(function(){if(window.nexusAppStorage)return;var pid=${safeId},p={},n=0;window.addEventListener('message',function(e){var d=e&&e.data;if(!d||d.type!=='nexus:app-storage-res'||!d.reqId)return;var c=p[d.reqId];if(!c)return;delete p[d.reqId];c(d.value);});window.nexusAppStorage={get:function(k){return new Promise(function(r){var id='s'+(++n)+'-'+Date.now();p[id]=r;parent.postMessage({type:'nexus:app-storage-get',projectId:pid,key:String(k),reqId:id},'*');setTimeout(function(){if(p[id]){delete p[id];r(null);}},1200);});},set:function(k,v){parent.postMessage({type:'nexus:app-storage-set',projectId:pid,key:String(k),value:v},'*');return Promise.resolve(true);}};})();</script>`;
}

export function handleAppStudioStorageMessage(
  ev: MessageEvent,
  iframe: HTMLIFrameElement | null,
  hostActiveId: string | null,
): void {
  if (!iframe || ev.source !== iframe.contentWindow || !hostActiveId) return;
  const d = ev.data as { type?: string; key?: string; value?: unknown; reqId?: string };
  if (!d || typeof d.key !== 'string' || !d.key || d.key.length > 128) return;
  // Always isolate storage by host-controlled active project ID (never trust d.projectId from iframe)
  const storageKey = `nexus_app_state:${hostActiveId}`;
  try {
    const current = JSON.parse(localStorage.getItem(storageKey) || '{}') as Record<string, unknown>;
    if (d.type === 'nexus:app-storage-set') {
      current[d.key] = d.value;
      const serialized = JSON.stringify(current);
      if (new TextEncoder().encode(serialized).byteLength > MAX_PROJECT_STORAGE_BYTES) {
        return;
      }
      localStorage.setItem(storageKey, serialized);
    } else if (d.type === 'nexus:app-storage-get' && typeof d.reqId === 'string' && d.reqId) {
      iframe.contentWindow?.postMessage(
        { type: 'nexus:app-storage-res', reqId: d.reqId, value: current[d.key] ?? null },
        '*',
      );
    }
  } catch {
    // Ignore storage errors
  }
}

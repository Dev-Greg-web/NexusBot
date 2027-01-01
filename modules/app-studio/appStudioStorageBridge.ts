/**
 * Builds an isolated postMessage storage bridge injected into App Studio iframes.
 * Works with strict sandbox="allow-scripts allow-forms allow-modals" (NO allow-same-origin).
 */
export function buildAppStorageBridgeScript(projectId: string): string {
  const safeId = JSON.stringify(String(projectId || 'default'));
  return `<script>
(function(){
  if (window.nexusAppStorage) return;
  var pid = ${safeId};
  var pending = {};
  var seq = 0;
  window.addEventListener('message', function(ev) {
    var d = ev && ev.data;
    if (!d || d.type !== 'nexus:app-storage-res' || !d.reqId) return;
    var cb = pending[d.reqId];
    if (!cb) return;
    delete pending[d.reqId];
    cb.resolve(d.value);
  });
  window.nexusAppStorage = {
    get: function(key) {
      return new Promise(function(resolve) {
        var reqId = 's' + (++seq) + '-' + Date.now();
        pending[reqId] = { resolve: resolve };
        try {
          parent.postMessage({ type: 'nexus:app-storage-get', projectId: pid, key: String(key), reqId: reqId }, '*');
        } catch (e) { resolve(null); }
        setTimeout(function(){ if (pending[reqId]) { delete pending[reqId]; resolve(null); } }, 1500);
      });
    },
    set: function(key, val) {
      try {
        parent.postMessage({ type: 'nexus:app-storage-set', projectId: pid, key: String(key), value: val }, '*');
      } catch (e) {}
      return Promise.resolve(true);
    }
  };
})();
</script>`;
}

export function injectStorageBridge(html: string, projectId: string): string {
  const bridge = buildAppStorageBridgeScript(projectId);
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${bridge}</head>`);
  if (/<body\b[^>]*>/i.test(html)) return html.replace(/<body\b[^>]*>/i, (m) => `${m}${bridge}`);
  return `${bridge}${html}`;
}

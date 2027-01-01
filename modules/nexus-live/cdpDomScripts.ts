export const READ_PAGE_SCRIPT = `(function() {
  var items = [];
  var seen = {};
  var skipRe = /^(arrow_drop_down|arrow_drop_up|more_vert|more_horiz|menu|close|search|add|edit|delete|settings|home|help|share|star|check|chevron_left|chevron_right|expand_more|expand_less)$/i;
  var els = document.querySelectorAll('h1, h2, h3, button, a, [role="link"], [role="button"], [role="listitem"], [role="article"], mat-card, [tabindex="0"]');
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var raw = (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ');
    if (!raw || raw.length > 120) continue;
    if (/^Google (Account:|apps$)/i.test(raw) || skipRe.test(raw)) continue;
    var key = raw.toLowerCase();
    if (seen[key]) continue;
    seen[key] = true;
    items.push(el.tagName.toLowerCase() + ': ' + raw);
    if (items.join('\\n').length > 3400) break;
  }
  return items.join('\\n').slice(0, 3500);
})()`;

export function buildClickTextScript(query: string): string {
  return `(function(queryRaw) {
    var q = String(queryRaw || '').toLowerCase().replace(/[\\s\\u00a0]+/g, '');
    if (!q) return null;
    var els = document.querySelectorAll('h1, h2, h3, a, button, span, div, mat-card, [role="link"], [role="button"], [aria-label]');
    var bestExact = null, bestPartial = null;
    for (var i = 0; i < els.length; i++) {
      var el = els[i], rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      var st = window.getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
      var rawText = (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ');
      if (!rawText || rawText.length > 200) continue;
      var nt = rawText.toLowerCase().replace(/[\\s\\u00a0]+/g, '');
      var aria = (el.getAttribute('aria-label') || '').toLowerCase().replace(/[\\s\\u00a0]+/g, '');
      var area = rect.width * rect.height;
      if (nt === q || aria === q) { if (!bestExact || area < bestExact.area) bestExact = { el: el, area: area, label: rawText }; }
      else if (nt.indexOf(q) !== -1 || (aria && aria.indexOf(q) !== -1)) { if (!bestPartial || area < bestPartial.area) bestPartial = { el: el, area: area, label: rawText }; }
    }
    var chosen = bestExact || bestPartial;
    if (!chosen) return null;
    chosen.el.scrollIntoView({ block: 'center', behavior: 'instant' });
    var r = chosen.el.getBoundingClientRect();
    var anchor = chosen.el.closest ? chosen.el.closest('a[href]') : null;
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), label: chosen.label.slice(0, 80), href: anchor ? anchor.href : null };
  })(${JSON.stringify(query)})`;
}

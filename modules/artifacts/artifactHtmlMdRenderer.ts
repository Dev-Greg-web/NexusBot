import type { ArtifactLayoutChoice, ArtifactSpec, WatermarkConfig } from './artifactThemes.ts';
import { buildAutoFooterText } from './artifactThemes.ts';

function escHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildWatermarkStyle(wm: WatermarkConfig, color: string): string {
  const posMap: Record<string, string> = {
    diagonal_center: `top:50%;left:50%;transform:translate(-50%,-50%) rotate(${wm.rotation}deg);font-size:${wm.scale ?? 48}pt;`,
    horizontal_center: `top:50%;left:50%;transform:translate(-50%,-50%) rotate(${wm.rotation}deg);font-size:${wm.scale ?? 44}pt;`,
    top_header: `top:12px;left:50%;transform:translateX(-50%) rotate(${wm.rotation}deg);font-size:${wm.scale ?? 11}pt;`,
    bottom_footer: `bottom:12px;left:50%;transform:translateX(-50%) rotate(${wm.rotation}deg);font-size:${wm.scale ?? 11}pt;`,
    side_left: `top:50%;left:10px;transform:translate(-40%,-50%) rotate(${wm.rotation}deg);font-size:${wm.scale ?? 12}pt;`,
    side_right: `top:50%;right:10px;transform:translate(40%,-50%) rotate(${wm.rotation}deg);font-size:${wm.scale ?? 12}pt;`,
    corner_tl: `top:12px;left:16px;transform:rotate(${wm.rotation}deg);font-size:${wm.scale ?? 10}pt;`,
    corner_tr: `top:12px;right:16px;transform:rotate(${wm.rotation}deg);font-size:${wm.scale ?? 10}pt;`,
    corner_bl: `bottom:12px;left:16px;transform:rotate(${wm.rotation}deg);font-size:${wm.scale ?? 10}pt;`,
    corner_br: `bottom:12px;right:16px;transform:rotate(${wm.rotation}deg);font-size:${wm.scale ?? 10}pt;`,
  };
  return `position:fixed;pointer-events:none;z-index:50;color:${color};opacity:${wm.opacity};font-weight:800;letter-spacing:.12em;text-transform:uppercase;white-space:nowrap;${posMap[wm.position] ?? posMap.diagonal_center}`;
}

function renderSectionsHtml(sections: ArtifactSpec['sections'], accent: string, border: string): string {
  if (!Array.isArray(sections) || sections.length === 0) return '';
  const parts: string[] = [];
  for (const sec of sections) {
    if (!sec || typeof sec !== 'object') continue;
    const type = String(sec.type ?? '');
    const heading = typeof (sec.heading ?? sec.title) === 'string' ? String(sec.heading ?? sec.title).trim() : '';
    const text = typeof (sec.text ?? sec.body ?? sec.content) === 'string' ? String(sec.text ?? sec.body ?? sec.content).trim() : '';
    const items = Array.isArray(sec.items) ? sec.items : Array.isArray(sec.bullets) ? sec.bullets : [];
    if (type === 'heading' && (text || heading)) parts.push(`<h2 class="sec-h">${escHtml(text || heading)}</h2>`);
    else if (type === 'callout' && (text || heading)) parts.push(`<aside class="callout" style="border-left:4px solid ${escHtml(accent)};padding:10px 14px;background:#fff;border-radius:8px;margin:12px 0;border:1px solid ${escHtml(border)}"><strong>${escHtml(heading || 'Wniosek')}</strong>${text ? `<p>${escHtml(text)}</p>` : ''}</aside>`);
    else {
      if (heading) parts.push(`<h3 class="sec-h">${escHtml(heading)}</h3>`);
      if (text) parts.push(`<p>${escHtml(text)}</p>`);
      if (items.length > 0) parts.push(`<ul>${items.map((it) => `<li>${escHtml(it)}</li>`).join('')}</ul>`);
    }
  }
  return parts.length > 0 ? `<section class="panel">${parts.join('')}</section>` : '';
}

export function renderArtifactHtml(spec: ArtifactSpec, layout: ArtifactLayoutChoice): string {
  const interactive = spec.interactiveHtml?.trim();
  if (interactive) {
    if (/^\s*(?:<!doctype\s+html|<html[\s>])/i.test(interactive)) return interactive;
    return `<!DOCTYPE html><html lang="${escHtml(spec.language || 'pl')}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(spec.title)}</title></head><body>${interactive}</body></html>`;
  }
  const { theme } = layout;
  const includeSources = spec.includeSources !== false;
  const wm = spec.watermark?.enabled && spec.watermark.text.trim() ? spec.watermark : null;
  const includeFooter = spec.includeFooter !== false && !(wm?.position === 'bottom_footer' && wm.replaceFooter);
  const footerText = spec.footerText?.trim() || buildAutoFooterText(spec.title, spec.language);

  const kpisHtml = (spec.kpis ?? []).slice(0, 4).map((k) => (
    `<div class="kpi"><div class="kpi-v">${escHtml(k.value)}</div><div class="kpi-l">${escHtml(k.label)}</div></div>`
  )).join('');

  const cardsHtml = (spec.cards ?? []).map((c) => (
    `<article class="card" style="border-top:3px solid ${escHtml(c.color || theme.accent)}"><h3>${escHtml(c.title)}</h3><p>${escHtml(c.description)}</p>${c.gain ? `<span class="badge">${escHtml(c.gain)}</span>` : ''}</article>`
  )).join('');

  const tablesHtml = (spec.tables ?? []).map((t) => {
    const th = t.headers.map((h) => `<th>${escHtml(h)}</th>`).join('');
    const tb = t.rows.map((r) => `<tr>${r.map((c) => `<td>${escHtml(c)}</td>`).join('')}</tr>`).join('');
    return `<section class="panel">${t.name ? `<h2>${escHtml(t.name)}</h2>` : ''}<table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></section>`;
  }).join('');

  const sourcesHtml = includeSources && (spec.sources?.length ?? 0) > 0
    ? `<section class="sources"><h2>Źródła</h2><ul>${spec.sources!.map((s, i) => `<li><strong>[${escHtml(s.id ?? i + 1)}]</strong> ${escHtml(s.title)}${s.url ? ` — <a href="${escHtml(s.url)}">${escHtml(s.url)}</a>` : ''}</li>`).join('')}</ul></section>`
    : '';

  const sectionsHtml = renderSectionsHtml(spec.sections, theme.accent, theme.border);
  const wmHtml = wm ? `<div style="${buildWatermarkStyle(wm, theme.primary)}">${escHtml(wm.text)}</div>` : '';
  const footerHtml = includeFooter ? `<footer><span>${escHtml(footerText)}</span><span>${escHtml(theme.name)}</span></footer>` : '';

  return `<!DOCTYPE html>
<html lang="${escHtml(spec.language || 'pl')}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(spec.title)}</title>
<style>
  *{box-sizing:border-box} body{margin:0;font-family:"${escHtml(theme.bodyFont)}","Segoe UI",sans-serif;background:${theme.surfaceAlt};color:${theme.text};line-height:1.55}
  .wrap{max-width:980px;margin:24px auto;padding:0 18px}
  header{background:linear-gradient(135deg,${theme.primary},${theme.secondary} 60%,${theme.accent});color:#fff;padding:34px 32px;border-radius:16px;margin-bottom:20px}
  header h1{font-family:"${escHtml(theme.headingFont)}","Segoe UI",sans-serif;margin:8px 0;font-size:2.1rem;line-height:1.1}
  .badge{display:inline-block;padding:3px 10px;border-radius:99px;font-size:.75rem;font-weight:700;background:${theme.accent}22;color:${theme.accent}}
  header .badge{background:rgba(255,255,255,.16);color:#fff;letter-spacing:.06em;text-transform:uppercase}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-top:18px}
  .kpi{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);border-radius:12px;padding:12px}
  .kpi-v{font-size:1.4rem;font-weight:700}.kpi-l{font-size:.72rem;opacity:.85;text-transform:uppercase}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin:16px 0}
  .card,.panel,.sources{background:#fff;border:1px solid ${theme.border};border-radius:12px;padding:16px;margin-bottom:16px}
  table{width:100%;border-collapse:collapse;font-size:.9rem} th{background:${theme.primary};color:#fff;text-align:left;padding:9px}
  td{padding:8px 9px;border-bottom:1px solid ${theme.border}} tr:nth-child(even) td{background:${theme.surfaceAlt}}
  footer{margin:24px 0;padding-top:12px;border-top:1px solid ${theme.border};display:flex;justify-content:space-between;font-size:.82rem;color:${theme.muted}}
  @media print{body{background:#fff}.wrap{margin:0;max-width:none}}
</style></head><body>${wmHtml}<div class="wrap">
<header><span class="badge">${escHtml(spec.badge || 'NEXUS ARTIFACT')}</span><h1>${escHtml(spec.title)}</h1>${spec.subtitle ? `<p>${escHtml(spec.subtitle)}</p>` : ''}${kpisHtml ? `<div class="kpis">${kpisHtml}</div>` : ''}</header>
${sectionsHtml}${cardsHtml ? `<div class="grid">${cardsHtml}</div>` : ''}${tablesHtml}${sourcesHtml}${footerHtml}
</div></body></html>`;
}

export function renderArtifactMarkdown(spec: ArtifactSpec, layout: ArtifactLayoutChoice): string {
  const includeSources = spec.includeSources !== false;
  const wm = spec.watermark?.enabled && spec.watermark.text.trim() ? spec.watermark : null;
  const includeFooter = spec.includeFooter !== false && !(wm?.position === 'bottom_footer' && wm.replaceFooter);
  const footerText = spec.footerText?.trim() || buildAutoFooterText(spec.title, spec.language);

  const lines: string[] = [];
  if (wm && ['top_header', 'corner_tl', 'corner_tr'].includes(wm.position)) {
    lines.push(`> *${wm.text.toUpperCase()}*`, '');
  }
  lines.push(`# ${spec.title}`);
  if (spec.subtitle) lines.push('', `*${spec.subtitle}*`);
  lines.push('', `> Styl: \`${layout.themeId}\` · Układ: \`${layout.heroVariant}\``);

  if ((spec.kpis ?? []).length > 0) {
    lines.push('', '## Kluczowe wskaźniki (KPI)', '', '| Wskaźnik | Wartość | Zmiana |', '| --- | --- | --- |');
    for (const k of spec.kpis!) lines.push(`| ${k.label} | **${k.value}** | ${k.delta ?? '—'} |`);
  }
  for (const sec of spec.sections ?? []) {
    if (!sec || typeof sec !== 'object') continue;
    const type = String(sec.type ?? '');
    const heading = typeof (sec.heading ?? sec.title) === 'string' ? String(sec.heading ?? sec.title).trim() : '';
    const text = typeof (sec.text ?? sec.body ?? sec.content) === 'string' ? String(sec.text ?? sec.body ?? sec.content).trim() : '';
    const items = Array.isArray(sec.items) ? sec.items : Array.isArray(sec.bullets) ? sec.bullets : [];
    if (type === 'heading' && (text || heading)) lines.push('', `## ${text || heading}`);
    else {
      if (heading) lines.push('', `### ${heading}`);
      if (text) lines.push('', text);
      if (items.length > 0) lines.push('', ...items.map((it) => `- ${String(it)}`));
    }
  }
  for (const c of spec.cards ?? []) {
    lines.push('', `### ${c.title}`, '', c.description);
    if (c.gain) lines.push(`- **Efekt:** ${c.gain}`);
  }
  for (const t of spec.tables ?? []) {
    if (t.name) lines.push('', `## ${t.name}`);
    lines.push('', `| ${t.headers.join(' | ')} |`, `| ${t.headers.map(() => '---').join(' | ')} |`);
    for (const r of t.rows) lines.push(`| ${r.join(' | ')} |`);
  }
  if ((spec.roadmap ?? []).length > 0) {
    lines.push('', '## Plan działania', '');
    spec.roadmap!.forEach((r, i) => lines.push(`${i + 1}. **${r.step}:** ${r.detail}`));
  }
  if (includeSources && (spec.sources ?? []).length > 0) {
    lines.push('', '## Źródła', '');
    spec.sources!.forEach((s, i) => lines.push(`- **[${s.id ?? i + 1}]** ${s.title}${s.url ? ` — ${s.url}` : ''}`));
  }
  if (wm && !['top_header', 'corner_tl', 'corner_tr'].includes(wm.position)) {
    lines.push('', `> *Znak wodny: ${wm.text.toUpperCase()} (${wm.position})*`);
  }
  if (includeFooter) {
    lines.push('', '---', `*${footerText}*`);
  }
  return lines.join('\n') + '\n';
}

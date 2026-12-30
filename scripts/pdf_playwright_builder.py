#!/usr/bin/env python3
"""NEXUS Playwright HTML->PDF Builder (modeled on a.py reference).

Supports shared ArtifactTheme, layout variants (anti-clone), SVG diagrams,
rounded Matplotlib charts, flexbox non-colliding footer, optional sources,
full WatermarkConfig on every page, and automatic overflow self-check.
"""

from __future__ import annotations

import base64
import html
import urllib.parse
from datetime import datetime
from typing import Any, Dict, List, Optional

from design_tokens import get_theme, normalize_watermark, render_chart_png

_MONTHS_PL = [
    "styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec",
    "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień",
]


def _esc(val: Any) -> str:
    return html.escape(str(val if val is not None else ""))


def _auto_footer(title: str, language: str = "pl") -> str:
    now = datetime.now()
    if str(language).lower().startswith("en"):
        date_str = now.strftime("%B %Y")
    else:
        date_str = f"{_MONTHS_PL[now.month - 1]} {now.year}"
    clean = (title or "Dokument").strip()[:72]
    return f"{clean} — {date_str}"


def _font_link(heading: str, body: str, use_unified_unicode: bool = False) -> str:
    if use_unified_unicode:
        return ""
    fams = []
    for f in dict.fromkeys([heading, body]):
        if f and f not in ("Segoe UI", "Arial", "Georgia"):
            fams.append(f"family={urllib.parse.quote_plus(f)}:wght@400;500;600;700;800")
    if not fams:
        return ""
    return f'<link href="https://fonts.googleapis.com/css2?{"&".join(fams)}&display=swap" rel="stylesheet">'


def _has_latin_ext(text: str) -> bool:
    return any(0x0100 <= ord(ch) <= 0x024F for ch in text)


def _watermark_css_and_html(wm: Optional[Dict[str, Any]], color: str) -> tuple[str, str]:
    if not wm:
        return "", ""
    pos = wm["position"]
    op = wm["opacity"]
    rot = wm["rotation"]
    pt = wm["fontPt"]
    txt = _esc(wm["text"])
    base = f"position:absolute;pointer-events:none;z-index:20;color:{color};opacity:{op};font-weight:800;letter-spacing:0.12em;text-transform:uppercase;white-space:nowrap;user-select:none;"
    pos_map = {
        "diagonal_center": f"top:50%;left:50%;transform:translate(-50%,-50%) rotate({rot}deg);font-size:{pt}pt;",
        "horizontal_center": f"top:50%;left:50%;transform:translate(-50%,-50%) rotate({rot}deg);font-size:{pt}pt;",
        "top_header": f"top:4mm;left:50%;transform:translateX(-50%) rotate({rot}deg);font-size:{pt}pt;",
        "bottom_footer": f"bottom:4mm;left:50%;transform:translateX(-50%) rotate({rot}deg);font-size:{pt}pt;",
        "side_left": f"top:50%;left:4mm;transform:translate(-40%,-50%) rotate({rot}deg);font-size:{pt}pt;",
        "side_right": f"top:50%;right:4mm;transform:translate(40%,-50%) rotate({rot}deg);font-size:{pt}pt;",
        "corner_tl": f"top:4mm;left:8mm;transform:rotate({rot}deg);font-size:{pt}pt;",
        "corner_tr": f"top:4mm;right:8mm;transform:rotate({rot}deg);font-size:{pt}pt;",
        "corner_bl": f"bottom:4mm;left:8mm;transform:rotate({rot}deg);font-size:{pt}pt;",
        "corner_br": f"bottom:4mm;right:8mm;transform:rotate({rot}deg);font-size:{pt}pt;",
    }
    style = base + pos_map.get(pos, pos_map["diagonal_center"])
    return "", f'<div class="wm-overlay" style="{style}">{txt}</div>'


def _hero_html(spec: Dict[str, Any], pal: Dict[str, str], hero_variant: str) -> str:
    title = _esc(spec.get("title") or spec.get("topic") or "Raport")
    subtitle = _esc(spec.get("subtitle") or "")
    badge = _esc(spec.get("badge") or "RAPORT ANALITYCZNY")
    kpis = (spec.get("kpis") or [])[:4]
    kpi_html = "".join(
        f'<div class="kpi"><div class="kpi-val">{_esc(k.get("value"))}</div>'
        f'<div class="kpi-lbl">{_esc(k.get("label"))}</div></div>'
        for k in kpis if isinstance(k, dict)
    )
    kpi_block = f'<div class="kpi-row">{kpi_html}</div>' if kpi_html else ""
    svg = (
        f'<svg class="hero-svg" viewBox="0 0 360 280" fill="none" xmlns="http://www.w3.org/2000/svg">'
        f'<circle cx="250" cy="110" r="105" stroke="{pal["accent"]}" stroke-width="1.2" stroke-dasharray="4 6" opacity="0.7"/>'
        f'<circle cx="250" cy="110" r="68" stroke="{pal["highlight"]}" stroke-width="1.4" opacity="0.65"/>'
        f'<circle cx="250" cy="110" r="32" fill="{pal["accent"]}" opacity="0.32"/>'
        f'<circle cx="250" cy="110" r="11" fill="{pal["highlight"]}"/>'
        f'<circle cx="152" cy="70" r="6" fill="{pal["accent"]}"/><circle cx="320" cy="184" r="7" fill="{pal["accent"]}"/>'
        f'<line x1="250" y1="110" x2="152" y2="70" stroke="{pal["accent"]}" stroke-width="1" opacity="0.5"/>'
        f'<line x1="250" y1="110" x2="320" y2="184" stroke="{pal["highlight"]}" stroke-width="1" opacity="0.5"/>'
        f'</svg>'
    )
    sub_html = f'<p class="hero-sub">{subtitle}</p>' if subtitle else ""
    return (
        f'<div class="hero hero-{_esc(hero_variant)}">{svg}'
        f'<div class="hero-badge"><span class="hero-dot"></span>{badge}</div>'
        f'<h1>{title}</h1>'
        f'{sub_html}'
        f'{kpi_block}</div>'
    )


def _diagram_html(sec: Dict[str, Any], pal: Dict[str, str]) -> str:
    title = _esc(sec.get("title") or "")
    caption = _esc(sec.get("caption") or "")
    lanes = sec.get("lanes") or []
    lane_rows = []
    for lane in lanes:
        if not isinstance(lane, dict):
            continue
        lbl = _esc(lane.get("label") or "")
        col = lane.get("color") or pal["accent"]
        nodes = [n for n in (lane.get("nodes") or []) if isinstance(n, dict)]
        node_htmls = []
        for idx, node in enumerate(nodes):
            nt = _esc(node.get("title") or "")
            ns = _esc(node.get("subtitle") or "")
            hl = f'border:2px solid {_esc(col)};background:{pal["surfaceAlt"]};' if node.get("highlight") else f'border:1px solid {pal["border"]};background:{pal["surface"]};'
            sub_div = f'<div class="diag-sub">{ns}</div>' if ns else ""
            node_htmls.append(f'<div class="diag-node" style="{hl}"><div class="diag-title">{nt}</div>{sub_div}</div>')
            if idx < len(nodes) - 1:
                node_htmls.append(f'<span class="diag-arrow" style="color:{_esc(col)};">→</span>')
        lbl_html = f'<div class="diag-lane-lbl" style="color:{_esc(col)};">{lbl}</div>' if lbl else ""
        lane_rows.append(f'<div class="diag-lane">{lbl_html}<div class="diag-nodes">{"".join(node_htmls)}</div></div>')
    title_html = f'<div class="chart-t">{title}</div>' if title else ""
    cap_html = f'<div class="cap">{caption}</div>' if caption else ""
    return f'<div class="diagram-box">{title_html}{"".join(lane_rows)}{cap_html}</div>'


def _heading_html(num: int, text: str, variant: str) -> str:
    n = f"{num:02d}"
    t = _esc(text)
    if variant == "accent_bar":
        return f'<h2 class="h-bar"><span class="h-num">{n}</span>{t}</h2>'
    if variant == "outlined_badge":
        return f'<h2 class="h-out"><span class="sec-outline">{n}</span>{t}</h2>'
    return f'<h2><span class="sec-pill">{n}</span>{t}</h2>'


def _cards_html(cards: List[Dict[str, Any]], pal: Dict[str, str], variant: str) -> str:
    if not cards:
        return ""
    items = []
    for i, c in enumerate(cards[:6]):
        if not isinstance(c, dict):
            continue
        col = str(c.get("color") or (pal["accent"] if i % 2 == 0 else pal["highlight"]))
        gain = _esc(c.get("gain") or "")
        gain_html = f'<span class="use-gain" style="color:{col};background:{pal["surfaceAlt"]};">{gain}</span>' if gain else ""
        items.append(
            f'<div class="use-card uc-{_esc(variant)}" style="--cc:{col};">'
            f'<div class="use-title"><span class="use-dot" style="background:{col};"></span>{_esc(c.get("title"))}</div>'
            f'<p class="use-desc">{_esc(c.get("description") or c.get("text") or "")}</p>'
            f'{gain_html}</div>'
        )
    return f'<div class="use-grid ug-{_esc(variant)}">{"".join(items)}</div>'


def _table_html(rows: List[List[Any]]) -> str:
    if not rows:
        return ""
    thead = "".join(f"<th>{_esc(c)}</th>" for c in rows[0])
    tbody = "".join(
        "<tr>" + "".join(
            f'<td class="{"col-key" if ci == 0 else ""}">{_esc(c)}</td>' for ci, c in enumerate(r)
        ) + "</tr>"
        for r in rows[1:]
    )
    return f"<table><thead><tr>{thead}</tr></thead><tbody>{tbody}</tbody></table>"


def _chart_html(chart_spec: Dict[str, Any], pal: Dict[str, str]) -> str:
    try:
        png = render_chart_png(chart_spec, pal, width_in=6.9, height_in=2.1, dpi=220)
        b64 = base64.b64encode(png).decode("ascii")
    except (ValueError, TypeError):
        return ""
    t = _esc(chart_spec.get("title") or "Wykres")
    s = _esc(chart_spec.get("subtitle") or "")
    cap = _esc(chart_spec.get("caption") or "")
    cap_html = f'<div class="cap">{cap}</div>' if cap else ""
    return (
        f'<div class="chart-card">'
        f'<div class="chart-hdr"><div class="chart-t">{t}</div><div class="chart-s">{s}</div></div>'
        f'<img class="chart-img" src="data:image/png;base64,{b64}" alt="{t}">'
        f'{cap_html}</div>'
    )


def _footer_html(show_footer: bool, footer_text: str, page_num: int, total_pages: int) -> str:
    if not show_footer:
        return '<div class="footer-spacer"></div>'
    return (
        f'<div class="footer"><span>{_esc(footer_text)}</span>'
        f'<span class="pg-num">{page_num:02d} / {total_pages:02d}</span></div>'
    )


def build_artifact_html(spec: Dict[str, Any], compact: bool = False) -> str:
    pal = get_theme(spec.get("theme"), spec.get("custom_palette"))
    hero_v = str(spec.get("heroVariant") or "dark_gradient_mesh")
    sec_v = str(spec.get("sectionVariant") or "pill_number")
    cards_v = str(spec.get("cardsVariant") or "icon_grid_2x3")
    title = str(spec.get("title") or spec.get("topic") or "Raport")
    lang = str(spec.get("language") or "pl")
    wm = normalize_watermark(spec)
    include_sources = bool(spec.get("includeSources", True))
    include_footer = bool(spec.get("includeFooter", True))
    if wm and wm["position"] == "bottom_footer" and wm["replaceFooter"]:
        include_footer = False
    footer_text = str(spec.get("footerText") or "").strip() or _auto_footer(title, lang)
    _, wm_div = _watermark_css_and_html(wm, pal["primary"])

    # Partition body blocks cleanly across pages
    blocks: List[str] = []
    sec_num = 1
    for p in (spec.get("paragraphs") or []):
        blocks.append(f'<p class="lead-text">{_esc(p)}</p>')
    for h in (spec.get("headings") or []):
        blocks.append(_heading_html(sec_num, str(h), sec_v))
        sec_num += 1
    for tbl in (spec.get("tables") or []):
        if isinstance(tbl, list) and tbl:
            blocks.append(_table_html(tbl))
        elif isinstance(tbl, dict) and tbl.get("headers"):
            blocks.append(_table_html([tbl["headers"]] + list(tbl.get("rows") or [])))
    if spec.get("cards"):
        blocks.append(_cards_html(spec["cards"], pal, cards_v))
    for c in (spec.get("callouts") or []):
        if isinstance(c, dict):
            col = pal.get(str(c.get("kind") or "insight").lower(), pal["accent"])
            blocks.append(
                f'<div class="callout" style="border-left-color:{col};">'
                f'<strong>{_esc(c.get("title") or "")}</strong> {_esc(c.get("text") or "")}</div>'
            )
    for ch in (spec.get("charts") or []):
        if isinstance(ch, dict):
            h_ch = _chart_html(ch, pal)
            if h_ch:
                blocks.append(h_ch)
    for sec in (spec.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        st = str(sec.get("type") or "").lower()
        if st == "heading":
            blocks.append(_heading_html(sec_num, str(sec.get("text") or ""), sec_v))
            sec_num += 1
        elif st == "paragraph":
            blocks.append(f'<p class="lead-text">{_esc(sec.get("text") or "")}</p>')
        elif st == "bullets":
            lis = "".join(f"<li>{_esc(it)}</li>" for it in (sec.get("items") or []))
            blocks.append(f'<ul class="nx-list">{lis}</ul>')
        elif st == "table" and sec.get("rows"):
            blocks.append(_table_html(sec["rows"]))
        elif st == "callout":
            col = pal.get(str(sec.get("kind") or "insight").lower(), pal["accent"])
            blocks.append(
                f'<div class="callout" style="border-left-color:{col};">'
                f'<strong>{_esc(sec.get("title") or "")}</strong> {_esc(sec.get("text") or "")}</div>'
            )
        elif st == "card_grid" and sec.get("cards"):
            cap = f'<div class="cap">{_esc(sec.get("caption"))}</div>' if sec.get("caption") else ""
            blocks.append(_cards_html(sec["cards"], pal, cards_v) + cap)
        elif st == "diagram":
            blocks.append(_diagram_html(sec, pal))
        elif st == "chart":
            h_ch = _chart_html(sec, pal)
            if h_ch:
                blocks.append(h_ch)
        elif st == "sources" and include_sources:
            items = sec.get("items") or []
            if items:
                def _fmt_src(idx: int, it: Any) -> str:
                    if isinstance(it, dict):
                        label = it.get("title") or it.get("citation") or it.get("url") or ""
                        url = it.get("url") or ""
                        sid = _esc(it.get("id") or idx + 1)
                        url_part = f' <span class="src-url">({_esc(url)})</span>' if url and url != label else ""
                        return f'<div><strong>[{sid}]</strong> {_esc(label)}{url_part}</div>'
                    return f'<div><strong>[{idx + 1}]</strong> {_esc(it)}</div>'
                s_items = "".join(_fmt_src(i, it) for i, it in enumerate(items))
                blocks.append(f'<div class="sources-box"><div class="sources-grid">{s_items}</div></div>')

    if spec.get("roadmap"):
        rm_items = "".join(
            f'<div class="rm-item"><div class="rm-num">{i + 1}</div>'
            f'<div class="rm-body"><strong>{_esc(r.get("step"))}:</strong> {_esc(r.get("detail"))}</div></div>'
            for i, r in enumerate(spec["roadmap"]) if isinstance(r, dict)
        )
        blocks.append(_heading_html(sec_num, "Plan działania", sec_v) + f'<div class="roadmap">{rm_items}</div>')
        sec_num += 1

    if include_sources and spec.get("sources"):
        s_items = "".join(
            f'<div><strong>[{_esc(s.get("id") or i + 1)}]</strong> {_esc(s.get("title") or s.get("url"))}'
            + (f' <span class="src-url">({_esc(s["url"])})</span>' if s.get("url") else "") + "</div>"
            for i, s in enumerate(spec["sources"]) if isinstance(s, dict)
        )
        blocks.append(_heading_html(sec_num, "Źródła", sec_v) + f'<div class="sources-box"><div class="sources-grid">{s_items}</div></div>')

    # Smart pagination: group blocks conservatively and avoid orphaned headings
    target_pages = max(1, min(30, int(spec.get("targetPages") or 0) or 1))
    pages_blocks: List[List[str]] = [[]]
    first_cap = 2 if not compact else 3
    other_cap = 5 if not compact else 7
    for b in blocks:
        cap = first_cap if len(pages_blocks) == 1 else other_cap
        if len(pages_blocks[-1]) >= cap and (len(pages_blocks) < target_pages or len(blocks) > other_cap):
            trailing_heading = None
            if pages_blocks[-1] and pages_blocks[-1][-1].lstrip().startswith("<h2"):
                trailing_heading = pages_blocks[-1].pop()
            pages_blocks.append([trailing_heading] if trailing_heading else [])
        pages_blocks[-1].append(b)
    # Never leave a heading orphaned as the sole/last element of a non-final page
    for i in range(len(pages_blocks) - 1):
        while pages_blocks[i] and pages_blocks[i][-1].lstrip().startswith("<h2"):
            pages_blocks[i + 1].insert(0, pages_blocks[i].pop())

    total = len(pages_blocks)
    hero = _hero_html(spec, pal, hero_v)
    pages_html = []
    for idx, p_blocks in enumerate(pages_blocks, start=1):
        top = hero if idx == 1 else (
            f'<div class="top-bar"><div class="top-brand"><span class="top-brand-dot"></span>{_esc(title[:56])}</div>'
            f'<div class="top-sec">{_esc(spec.get("badge") or "RAPORT")}</div></div>'
        )
        body_cls = "content" if idx == 1 else "content-sub"
        pages_html.append(
            f'<section class="page{" compact" if compact else ""}">'
            f'{wm_div}{top}<div class="{body_cls}">{"".join(p_blocks)}</div>'
            f'{_footer_html(include_footer, footer_text, idx, total)}</section>'
        )

    hf = pal["headingFont"]
    bf = pal["bodyFont"]
    joined_pages = "".join(pages_html)
    # Google Fonts splits latin and latin-ext into separate woff2 subsets; Chromium then emits
    # separate PDF font objects mid-word around Polish diacritics, breaking pypdf/copy-paste extraction.
    use_unified_unicode = str(lang).lower().startswith("pl") or _has_latin_ext(joined_pages)
    if use_unified_unicode:
        hf = "Segoe UI"
        bf = "Segoe UI"
    return f"""<!DOCTYPE html>
<html lang="{_esc(lang)}">
<head>
<meta charset="UTF-8">
<title>{_esc(title)}</title>
{_font_link(hf, bf, use_unified_unicode=use_unified_unicode)}
<style>
  @page {{ size: A4; margin: 0; }}
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0;
    font-family: "{bf}", "Segoe UI", Arial, "DejaVu Sans", sans-serif;
    color: {pal["text"]}; background: {pal["surface"]};
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }}
  .page {{
    width: 210mm; height: 297mm; position: relative; overflow: hidden;
    page-break-after: always; break-after: page;
    background: {pal["surface"]}; display: flex; flex-direction: column;
  }}
  .page:last-child {{ page-break-after: auto; break-after: auto; }}
  .hero {{ position: relative; flex-shrink: 0; padding: 12mm 16mm 9mm 16mm; overflow: hidden; color: #FFFFFF; }}
  .hero-dark_gradient_mesh {{ background: linear-gradient(135deg, {pal["primary"]} 0%, {pal["secondary"]} 58%, {pal["accent"]} 100%); }}
  .hero-split_cover_accent {{ background: linear-gradient(110deg, {pal["primary"]} 0%, {pal["primary"]} 68%, {pal["accent"]} 68%, {pal["secondary"]} 100%); }}
  .hero-clean_light_editorial {{ background: {pal["surfaceAlt"]}; color: {pal["text"]}; border-bottom: 4px solid {pal["accent"]}; }}
  .hero-clean_light_editorial .hero-sub {{ color: {pal["muted"]}; }}
  .hero-clean_light_editorial .kpi {{ background: #FFFFFF; border-color: {pal["border"]}; }}
  .hero-clean_light_editorial .kpi-val {{ color: {pal["primary"]}; }}
  .hero-clean_light_editorial .kpi-lbl {{ color: {pal["accent"]}; }}
  .hero-geometric_corner_band {{ background: linear-gradient(155deg, {pal["primary"]} 0%, {pal["secondary"]} 100%); border-top: 6px solid {pal["highlight"]}; }}
  .hero-svg {{ position: absolute; top: -10px; right: -10px; width: 320px; height: 250px; opacity: 0.42; }}
  .hero-badge {{ display: inline-flex; align-items: center; gap: 6px; background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.28); padding: 4px 11px; border-radius: 99px; font-size: 7pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 11px; position: relative; z-index: 2; }}
  .hero-clean_light_editorial .hero-badge {{ background: {pal["accent"]}18; border-color: {pal["accent"]}44; color: {pal["accent"]}; }}
  .hero-dot {{ width: 6px; height: 6px; border-radius: 50%; background: {pal["highlight"]}; display: inline-block; }}
  .hero h1 {{ font-family: "{hf}", "Segoe UI", sans-serif; font-size: 27pt; line-height: 1.06; font-weight: 700; margin: 0 0 8px 0; position: relative; z-index: 2; letter-spacing: -0.02em; }}
  .hero-sub {{ font-size: 10pt; line-height: 1.45; color: #E2E8F0; max-width: 82%; margin: 0 0 14px 0; position: relative; z-index: 2; }}
  .kpi-row {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 9px; position: relative; z-index: 2; }}
  .kpi {{ background: rgba(255,255,255,0.09); border: 1px solid rgba(255,255,255,0.18); border-radius: 10px; padding: 8px 10px; }}
  .kpi-val {{ font-family: "{hf}", sans-serif; font-size: 13pt; font-weight: 700; line-height: 1.1; }}
  .kpi-lbl {{ font-size: 6.5pt; opacity: 0.85; text-transform: uppercase; letter-spacing: 0.06em; margin-top: 3px; font-weight: 600; }}
  .top-bar {{ flex-shrink: 0; display: flex; justify-content: space-between; align-items: center; padding: 9mm 16mm 3.5mm 16mm; border-bottom: 1.5px solid {pal["primary"]}; }}
  .top-brand {{ display: flex; align-items: center; gap: 8px; font-family: "{hf}", sans-serif; font-weight: 700; font-size: 8.8pt; color: {pal["text"]}; }}
  .top-brand-dot {{ width: 9px; height: 9px; border-radius: 50%; background: linear-gradient(135deg, {pal["accent"]}, {pal["highlight"]}); }}
  .top-sec {{ font-size: 6.8pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: {pal["accent"]}; }}
  .content, .content-sub {{ padding: 8mm 16mm 4mm 16mm; flex: 1; min-height: 0; overflow: hidden; }}
  .compact .content, .compact .content-sub {{ padding: 5mm 15mm 3mm 15mm; font-size: 8.2pt; }}
  .compact .chart-img {{ max-height: 44mm; object-fit: contain; }}
  h2 {{ font-family: "{hf}", "Segoe UI", sans-serif; font-size: 12.4pt; font-weight: 700; color: {pal["text"]}; margin: 10px 0 6px 0; display: flex; align-items: center; gap: 8px; break-after: avoid; page-break-after: avoid; }}
  .h-bar {{ border-left: 4px solid {pal["accent"]}; padding-left: 9px; }}
  .h-num {{ color: {pal["accent"]}; font-size: 10pt; }}
  .sec-pill {{ background: {pal["primary"]}; color: #FFFFFF; font-size: 7pt; font-weight: 700; padding: 2px 7px; border-radius: 6px; }}
  .sec-outline {{ border: 1.5px solid {pal["accent"]}; color: {pal["accent"]}; font-size: 7pt; font-weight: 700; padding: 1px 6px; border-radius: 6px; }}
  .lead-text {{ font-size: 8.9pt; line-height: 1.5; color: {pal["text"]}; margin: 0 0 9px 0; }}
  .nx-list {{ margin: 4px 0 9px 0; padding-left: 16px; font-size: 8.6pt; line-height: 1.48; }}
  .callout {{ background: {pal["surfaceAlt"]}; border-left: 4px solid {pal["accent"]}; border-radius: 0 9px 9px 0; padding: 9px 12px; font-size: 8.3pt; line-height: 1.45; margin: 7px 0 10px 0; }}
  table {{ width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid {pal["border"]}; border-radius: 9px; overflow: hidden; font-size: 7.9pt; margin: 6px 0 10px 0; }}
  thead th {{ background: linear-gradient(90deg, {pal["primary"]} 0%, {pal["secondary"]} 100%); color: #FFFFFF; font-size: 7pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 7px 9px; text-align: left; }}
  tbody td {{ padding: 6.5px 9px; border-bottom: 1px solid {pal["border"]}; vertical-align: top; line-height: 1.36; }}
  tbody tr:last-child td {{ border-bottom: none; }}
  tbody tr:nth-child(even) td {{ background: {pal["surfaceAlt"]}; }}
  td.col-key {{ font-weight: 700; }}
  .use-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 9px; margin: 7px 0 10px 0; }}
  .ug-compact_horizontal_rows {{ grid-template-columns: 1fr; gap: 6px; }}
  .use-card {{ border: 1px solid {pal["border"]}; border-radius: 10px; padding: 9px 11px; background: #FFFFFF; }}
  .uc-accent_top_strip {{ border-top: 3px solid var(--cc, {pal["accent"]}); }}
  .use-title {{ display: flex; align-items: center; gap: 7px; font-family: "{hf}", sans-serif; font-size: 9pt; font-weight: 700; margin-bottom: 4px; }}
  .use-dot {{ width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }}
  .use-desc {{ font-size: 7.7pt; line-height: 1.4; color: {pal["muted"]}; margin: 0 0 5px 0; }}
  .use-gain {{ font-size: 6.9pt; font-weight: 700; display: inline-block; padding: 2px 7px; border-radius: 5px; }}
  .chart-card {{ border: 1px solid {pal["border"]}; border-radius: 10px; padding: 7px 10px 5px 10px; margin: 5px 0 9px 0; background: #FFFFFF; }}
  .chart-hdr {{ display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 2px; }}
  .chart-t {{ font-family: "{hf}", sans-serif; font-size: 8.7pt; font-weight: 700; }}
  .chart-s {{ font-size: 6.7pt; color: {pal["muted"]}; }}
  .chart-img {{ width: 100%; height: auto; display: block; }}
  .cap {{ font-size: 6.9pt; color: {pal["muted"]}; margin-top: 3px; text-align: center; }}
  .diagram-box {{ background: {pal["surfaceAlt"]}; border: 1px solid {pal["border"]}; border-radius: 10px; padding: 9px 11px; margin: 7px 0; }}
  .diag-lane {{ display: flex; align-items: center; gap: 8px; margin: 5px 0; flex-wrap: wrap; }}
  .diag-lane-lbl {{ font-size: 7.4pt; font-weight: 700; min-width: 64px; text-transform: uppercase; letter-spacing: 0.04em; }}
  .diag-nodes {{ display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex: 1; }}
  .diag-node {{ border-radius: 8px; padding: 5px 9px; font-size: 7.8pt; }}
  .diag-title {{ font-weight: 700; color: {pal["text"]}; }}
  .diag-sub {{ font-size: 6.9pt; color: {pal["muted"]}; margin-top: 2px; }}
  .diag-arrow {{ font-weight: 700; font-size: 10pt; }}
  .roadmap {{ display: flex; flex-direction: column; gap: 5px; margin: 5px 0 8px 0; }}
  .rm-item {{ display: flex; gap: 9px; align-items: center; background: {pal["surfaceAlt"]}; border: 1px solid {pal["border"]}; border-radius: 8px; padding: 5.5px 10px; }}
  .rm-num {{ width: 21px; height: 21px; border-radius: 50%; background: {pal["accent"]}; color: #FFFFFF; font-family: "{hf}", sans-serif; font-weight: 700; font-size: 8pt; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }}
  .rm-body {{ font-size: 7.7pt; line-height: 1.35; }}
  .sources-box {{ background: {pal["surfaceAlt"]}; border-left: 3.5px solid {pal["accent"]}; border-radius: 0 8px 8px 0; padding: 6px 10px; font-size: 7pt; line-height: 1.42; color: {pal["muted"]}; }}
  .sources-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 2px 14px; }}
  .src-url {{ font-size: 6.4pt; opacity: 0.8; }}
  .footer {{ margin: auto 16mm 9mm 16mm; flex-shrink: 0; display: flex; justify-content: space-between; align-items: center; padding-top: 5px; border-top: 1px solid {pal["border"]}; font-size: 7pt; color: {pal["muted"]}; }}
  .footer-spacer {{ height: 9mm; margin-top: auto; flex-shrink: 0; }}
  .pg-num {{ font-family: "{hf}", sans-serif; font-weight: 700; color: {pal["accent"]}; background: {pal["surfaceAlt"]}; padding: 2px 8px; border-radius: 99px; font-size: 6.8pt; }}
</style>
</head>
<body>
{"".join(pages_html)}
</body>
</html>"""


def render_pdf_playwright_bytes(spec: Dict[str, Any]) -> tuple[bytes, List[Dict[str, Any]]]:
    """Render HTML->PDF with Playwright and run scrollHeight <= clientHeight self-check."""
    from playwright.sync_api import sync_playwright

    overflows: List[Dict[str, Any]] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            args=[
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
                "--disable-software-rasterizer",
            ]
        )
        page = None
        try:
            page = browser.new_page()
            for compact in (False, True):
                html_str = build_artifact_html(spec, compact=compact)
                page.set_content(html_str, wait_until="load")
                overflows = page.evaluate(
                    """() => Array.from(document.querySelectorAll('.page')).map((el, i) => ({
                        page: i + 1,
                        scrollH: el.scrollHeight,
                        clientH: el.clientHeight,
                        overflowPx: Math.max(0, el.scrollHeight - el.clientHeight)
                    })).filter(x => x.overflowPx > 1)"""
                )
                if not overflows:
                    break
            pdf_bytes = page.pdf(
                format="A4",
                print_background=True,
                margin={"top": "0", "right": "0", "bottom": "0", "left": "0"},
                display_header_footer=False,
            )
        finally:
            if page is not None:
                try:
                    page.close()
                except Exception:
                    pass
            browser.close()
    return pdf_bytes, overflows

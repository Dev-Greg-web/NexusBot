#!/usr/bin/env python3
"""NEXUS DOCX 2.0 Builder (pure stdlib zipfile + OOXML, compatible with docx_xml_edit.py).

Supports shared ArtifactTheme, 300 DPI Matplotlib charts, styled tables/KPIs/cards,
optional footer (custom/auto), optional sources, and full WatermarkConfig in OOXML
header/footer (VML for center/diagonal/side + aligned text for top/bottom/corners).
"""

from __future__ import annotations

import os
import zipfile
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from design_tokens import contrast_fg, get_theme, is_dark_hex, normalize_watermark, render_chart_png

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
WP_NS = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"
PIC_NS = "http://schemas.openxmlformats.org/drawingml/2006/picture"
V_NS = "urn:schemas-microsoft-com:vml"
O_NS = "urn:schemas-microsoft-com:office:office"


def _xml_escape(text: str) -> str:
    return str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _hex(color: str) -> str:
    return str(color or "#000000").lstrip("#").upper()


def _styles_xml(pal: Dict[str, str]) -> str:
    p = _hex(pal["primary"])
    s = _hex(pal["secondary"])
    t = _hex(pal["text"])
    font = _xml_escape(pal.get("bodyFont") or "Segoe UI")
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:styles xmlns:w="{W_NS}">'
        f'<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="{font}" w:hAnsi="{font}"/><w:color w:val="{t}"/><w:sz w:val="21"/></w:rPr></w:style>'
        f'<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:color w:val="{p}"/><w:sz w:val="40"/></w:rPr></w:style>'
        f'<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:color w:val="{p}"/><w:sz w:val="28"/></w:rPr></w:style>'
        f'<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:color w:val="{s}"/><w:sz w:val="24"/></w:rPr></w:style>'
        '</w:styles>'
    )


def _p_xml(text: str, style: Optional[str] = None, bold: bool = False, color: Optional[str] = None, align: Optional[str] = None) -> str:
    ppr_parts = []
    if style:
        ppr_parts.append(f'<w:pStyle w:val="{style}"/>')
    if align:
        ppr_parts.append(f'<w:jc w:val="{align}"/>')
    ppr = f'<w:pPr>{"".join(ppr_parts)}</w:pPr>' if ppr_parts else ""
    rpr_parts = []
    if bold:
        rpr_parts.append("<w:b/>")
    if color:
        rpr_parts.append(f'<w:color w:val="{_hex(color)}"/>')
    rpr = f"<w:rPr>{''.join(rpr_parts)}</w:rPr>" if rpr_parts else ""
    return f'<w:p>{ppr}<w:r>{rpr}<w:t xml:space="preserve">{_xml_escape(text)}</w:t></w:r></w:p>'


def _callout_xml(c: Dict[str, Any], pal: Dict[str, str]) -> str:
    kind = str(c.get("kind") or "insight").lower()
    stripe = _hex(pal.get(kind, pal["accent"]))
    fill = _hex(pal["surfaceAlt"])
    title = str(c.get("title") or "").strip()
    text = str(c.get("text") or "").strip()
    full = f"{title}: {text}" if title else text
    return (
        '<w:p><w:pPr>'
        f'<w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>'
        f'<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="{stripe}"/></w:pBdr>'
        f'</w:pPr><w:r><w:rPr><w:color w:val="{_hex(pal["text"])}"/></w:rPr>'
        f'<w:t xml:space="preserve">{_xml_escape(full)}</w:t></w:r></w:p>'
    )


def _table_xml(rows: List[List[Any]], pal: Dict[str, str]) -> str:
    if not rows:
        return ""
    border = _hex(pal["border"])
    hdr_bg = _hex(pal["primary"])
    hdr_fg = _hex(contrast_fg(pal["primary"]))
    alt_bg = _hex(pal["surfaceAlt"])
    tbl_pr = (
        '<w:tblPr><w:tblW w:w="0" w:type="auto"/>'
        f'<w:tblBorders><w:top w:val="single" w:sz="4" w:color="{border}"/>'
        f'<w:left w:val="single" w:sz="4" w:color="{border}"/>'
        f'<w:bottom w:val="single" w:sz="4" w:color="{border}"/>'
        f'<w:right w:val="single" w:sz="4" w:color="{border}"/>'
        f'<w:insideH w:val="single" w:sz="4" w:color="{border}"/>'
        f'<w:insideV w:val="single" w:sz="4" w:color="{border}"/></w:tblBorders>'
        '<w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/>'
        '<w:bottom w:w="80" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>'
    )
    col_count = max(len(r) for r in rows) if rows else 0
    col_w = int(9360 / max(1, col_count))
    grid_cols = "".join(f'<w:gridCol w:w="{col_w}"/>' for _ in range(col_count))
    tbl_grid = f'<w:tblGrid>{grid_cols}</w:tblGrid>'
    tr_list = []
    for r_idx, row in enumerate(rows):
        tc_list = []
        for cell in row:
            val = str(cell if cell is not None else "")
            if r_idx == 0:
                shd = f'<w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="{hdr_bg}"/></w:tcPr>'
                tc_list.append(f'<w:tc>{shd}{_p_xml(val, bold=True, color=hdr_fg)}</w:tc>')
            else:
                shd = f'<w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="{alt_bg}"/></w:tcPr>' if r_idx % 2 == 0 else ""
                tc_list.append(f'<w:tc>{shd}{_p_xml(val)}</w:tc>')
        tr_list.append(f'<w:tr>{"".join(tc_list)}</w:tr>')
    return f'<w:tbl>{tbl_pr}{tbl_grid}{"".join(tr_list)}</w:tbl>'


def _kpis_xml(kpis: List[Dict[str, Any]], pal: Dict[str, str]) -> str:
    items = kpis[:4]
    if not items:
        return ""
    border, accent, fill = _hex(pal["border"]), _hex(pal["accent"]), _hex(pal["surfaceAlt"])
    col_w = int(9360 / max(1, len(items)))
    grid_cols = "".join(f'<w:gridCol w:w="{col_w}"/>' for _ in items)
    grid = f'<w:tblGrid>{grid_cols}</w:tblGrid>'
    cells = []
    for k in items:
        paras = [_p_xml(str(k.get("label") or ""), color=pal["muted"]), _p_xml(str(k.get("value") or ""), bold=True, color=pal["primary"])]
        if k.get("delta"):
            paras.append(_p_xml(str(k["delta"]), color=pal["accent"]))
        cells.append(
            f'<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>'
            f'<w:tcBorders><w:top w:val="single" w:sz="18" w:color="{accent}"/>'
            f'<w:left w:val="single" w:sz="4" w:color="{border}"/>'
            f'<w:bottom w:val="single" w:sz="4" w:color="{border}"/>'
            f'<w:right w:val="single" w:sz="4" w:color="{border}"/></w:tcBorders></w:tcPr>{"".join(paras)}</w:tc>'
        )
    return f'<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr>{grid}<w:tr>{"".join(cells)}</w:tr></w:tbl>'


def _drawing_xml(rel_id: str, doc_pr_id: int, cx: int = 5486400, cy: int = 2743200) -> str:
    return (
        '<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
        f'<wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{doc_pr_id}" name="Chart {doc_pr_id}"/>'
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:pic><pic:nvPicPr><pic:cNvPr id="{doc_pr_id}" name="chart_{doc_pr_id}.png"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="{rel_id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>'
        '</wp:inline></w:drawing></w:r></w:p>'
    )


def _card_grid_xml(cards: List[Dict[str, Any]], pal: Dict[str, str]) -> str:
    items = cards[:3]
    if not items:
        return ""
    border, fill = _hex(pal["border"]), _hex(pal["surfaceAlt"])
    col_w = int(9360 / max(1, len(items)))
    grid_cols = "".join(f'<w:gridCol w:w="{col_w}"/>' for _ in items)
    grid = f'<w:tblGrid>{grid_cols}</w:tblGrid>'
    cells = []
    for card in items:
        accent = _hex(str(card.get("color") or pal["accent"]))
        paras = []
        if card.get("badge"):
            paras.append(_p_xml(str(card["badge"]).upper(), bold=True, color=pal["accent"]))
        paras.append(_p_xml(str(card.get("title") or ""), bold=True, color=pal["primary"]))
        if card.get("description"):
            paras.append(_p_xml(str(card["description"]), color=pal["text"]))
        for it in (card.get("items") or []):
            paras.append(_p_xml(f"• {str(it)}", color=pal["text"]))
        cells.append(
            f'<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>'
            f'<w:tcBorders><w:top w:val="single" w:sz="18" w:color="{accent}"/>'
            f'<w:left w:val="single" w:sz="4" w:color="{border}"/>'
            f'<w:bottom w:val="single" w:sz="4" w:color="{border}"/>'
            f'<w:right w:val="single" w:sz="4" w:color="{border}"/></w:tcBorders></w:tcPr>{"".join(paras)}</w:tc>'
        )
    return f'<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr>{grid}<w:tr>{"".join(cells)}</w:tr></w:tbl>'


def _build_header_xml(wm: Optional[Dict[str, Any]], pal: Dict[str, str]) -> Optional[str]:
    if not wm:
        return None
    pos = wm["position"]
    txt = _xml_escape(wm["text"])
    col = _hex(pal["muted"])
    op = wm["opacity"]
    rot = wm["rotation"]
    pt = wm["fontPt"]
    if pos in ("diagonal_center", "horizontal_center", "side_left", "side_right"):
        h_pos = "left" if pos == "side_left" else ("right" if pos == "side_right" else "center")
        style = (
            f"position:absolute;margin-left:0;margin-top:0;width:468pt;height:80pt;rotation:{int(rot)};"
            f"z-index:-251658240;mso-position-horizontal:{h_pos};mso-position-horizontal-relative:page;"
            "mso-position-vertical:center;mso-position-vertical-relative:page"
        )
        return (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<w:hdr xmlns:w="{W_NS}" xmlns:v="{V_NS}" xmlns:o="{O_NS}">'
            '<w:p><w:r><w:pict>'
            f'<v:shape id="NexusWatermark" type="#_x0000_t136" style="{style}" fillcolor="#{col}" stroked="f">'
            f'<v:fill opacity="{op}"/>'
            f'<v:textpath style="font-family:&quot;Segoe UI&quot;;font-size:{int(pt)}pt;font-weight:bold" string="{txt}"/>'
            '</v:shape></w:pict></w:r></w:p></w:hdr>'
        )
    if pos in ("top_header", "corner_tl", "corner_tr"):
        align = "left" if pos == "corner_tl" else ("right" if pos == "corner_tr" else "center")
        return (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<w:hdr xmlns:w="{W_NS}">{_p_xml(wm["text"], color=pal["muted"], align=align)}</w:hdr>'
        )
    return None


def _build_footer_xml(include_footer: bool, footer_text: str, wm: Optional[Dict[str, Any]], pal: Dict[str, str]) -> Optional[str]:
    wm_footer = wm if (wm and wm["position"] in ("bottom_footer", "corner_bl", "corner_br")) else None
    if not include_footer and not wm_footer:
        return None
    parts: List[str] = []
    if wm_footer:
        align = "left" if wm_footer["position"] == "corner_bl" else ("right" if wm_footer["position"] == "corner_br" else "center")
        parts.append(_p_xml(wm_footer["text"], color=pal["muted"], align=align))
    if include_footer:
        parts.append(
            f'<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="{_hex(pal["border"])}"/></w:pBdr></w:pPr>'
            f'<w:r><w:rPr><w:color w:val="{_hex(pal["muted"])}"/><w:sz w:val="16"/></w:rPr>'
            f'<w:t xml:space="preserve">{_xml_escape(footer_text)}   |   Strona </w:t></w:r>'
            '<w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>'
        )
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="{W_NS}">{"".join(parts)}</w:ftr>'


def write_docx_v2(out_path: str, spec: Dict[str, Any], atomic_path_fn) -> None:
    pal = get_theme(spec.get("theme"), spec.get("custom_palette"))
    wm = normalize_watermark(spec)
    include_sources = bool(spec.get("includeSources", True))
    include_footer = bool(spec.get("includeFooter", True))
    if wm and wm["position"] == "bottom_footer" and wm["replaceFooter"]:
        include_footer = False
    title = str(spec.get("title") or spec.get("topic") or "").strip()
    footer_text = str(spec.get("footerText") or "").strip() or f"{title or 'Dokument'} — {datetime.now().strftime('%m/%Y')}"

    body_parts: List[str] = []
    media_files: List[Tuple[str, str, bytes]] = []

    cover = spec.get("cover") if isinstance(spec.get("cover"), dict) else None
    if cover and cover.get("enabled", True):
        accent_hex, pri_hex = _hex(pal["accent"]), _hex(pal["primary"])
        pri_fg = _hex(contrast_fg(pal["primary"]))
        cover_paras = [_p_xml(str(cover.get("kicker") or spec.get("badge") or "RAPORT ANALITYCZNY").upper(), bold=True, color=pal["accent"])]
        if title:
            cover_paras.append(_p_xml(title, style="Title", bold=True, color=pri_fg))
        if cover.get("subtitle") or spec.get("subtitle"):
            cover_paras.append(_p_xml(str(cover.get("subtitle") or spec.get("subtitle")), color=pri_fg))
        body_parts.append(
            f'<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid><w:gridCol w:w="9360"/></w:tblGrid>'
            f'<w:tr><w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="{pri_hex}"/>'
            f'<w:tcBorders><w:top w:val="single" w:sz="24" w:color="{accent_hex}"/></w:tcBorders>'
            '<w:tcMar><w:top w:w="220" w:type="dxa"/><w:left w:w="240" w:type="dxa"/><w:bottom w:w="220" w:type="dxa"/><w:right w:w="240" w:type="dxa"/></w:tcMar>'
            f'</w:tcPr>{"".join(cover_paras)}</w:tc></w:tr></w:tbl>'
        )
    elif title:
        body_parts.append(_p_xml(title, style="Title", bold=True, color=pal["primary"]))
    if spec.get("subtitle") and not (cover and cover.get("enabled", True)):
        body_parts.append(_p_xml(str(spec["subtitle"]), color=pal["muted"]))
    if spec.get("kpis"):
        body_parts.append(_kpis_xml(spec["kpis"], pal))
    for h in (spec.get("headings") or []):
        if str(h).strip():
            body_parts.append(_p_xml(str(h).strip(), style="Heading1", bold=True, color=pal["primary"]))
    for p in (spec.get("paragraphs") or []):
        body_parts.append(_p_xml(str(p), color=pal["text"]))
    for b in (spec.get("bullets") or []):
        body_parts.append(_p_xml(f"• {str(b).strip()}", color=pal["text"]))
    for c in (spec.get("callouts") or []):
        if isinstance(c, dict):
            body_parts.append(_callout_xml(c, pal))
    for tbl in (spec.get("tables") or []):
        if isinstance(tbl, list) and tbl:
            body_parts.append(_table_xml(tbl, pal))
        elif isinstance(tbl, dict) and tbl.get("headers"):
            body_parts.append(_table_xml([tbl["headers"]] + list(tbl.get("rows") or []), pal))
    if spec.get("cards"):
        body_parts.append(_card_grid_xml(spec["cards"], pal))

    chart_idx = 0
    for chart in (spec.get("charts") or []):
        if isinstance(chart, dict):
            try:
                chart_idx += 1
                png = render_chart_png(chart, pal, width_in=6.2, height_in=2.8, dpi=300)
                media_files.append((f"rIdChart{chart_idx}", f"word/media/chart_{chart_idx}.png", png))
                body_parts.append(_drawing_xml(f"rIdChart{chart_idx}", chart_idx))
            except (ValueError, TypeError):
                continue

    for sec in (spec.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        stype = str(sec.get("type") or "").lower()
        if stype == "heading":
            body_parts.append(_p_xml(str(sec.get("text") or ""), style="Heading1", bold=True, color=pal["primary"]))
        elif stype == "paragraph":
            body_parts.append(_p_xml(str(sec.get("text") or ""), color=pal["text"]))
        elif stype == "bullets":
            for it in (sec.get("items") or []):
                body_parts.append(_p_xml(f"• {str(it)}", color=pal["text"]))
        elif stype == "table" and sec.get("rows"):
            body_parts.append(_table_xml(sec["rows"], pal))
        elif stype == "kpi_row" and sec.get("items"):
            body_parts.append(_kpis_xml(sec["items"], pal))
        elif stype == "callout":
            body_parts.append(_callout_xml(sec, pal))
        elif stype == "card_grid" and sec.get("cards"):
            body_parts.append(_card_grid_xml(sec["cards"], pal))
        elif stype == "chart":
            try:
                chart_idx += 1
                png = render_chart_png(sec, pal, width_in=6.2, height_in=2.8, dpi=300)
                media_files.append((f"rIdChart{chart_idx}", f"word/media/chart_{chart_idx}.png", png))
                body_parts.append(_drawing_xml(f"rIdChart{chart_idx}", chart_idx))
            except (ValueError, TypeError):
                continue
        elif stype == "sources" and include_sources:
            body_parts.append(_p_xml(str(sec.get("heading") or "Źródła"), style="Heading1", bold=True, color=pal["primary"]))
            for item in (sec.get("items") or []):
                body_parts.append(_p_xml(f"• {item.get('title') if isinstance(item, dict) else item}", color=pal["muted"]))
        elif stype == "page_break":
            body_parts.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')

    if spec.get("roadmap"):
        body_parts.append(_p_xml("Plan działania", style="Heading1", bold=True, color=pal["primary"]))
        for i, r in enumerate(spec["roadmap"], start=1):
            if isinstance(r, dict):
                body_parts.append(_p_xml(f"{i}. {r.get('step')}: {r.get('detail')}", color=pal["text"]))

    if include_sources and spec.get("sources"):
        body_parts.append(_p_xml("Źródła", style="Heading1", bold=True, color=pal["primary"]))
        for s in spec["sources"]:
            if isinstance(s, dict):
                lbl = str(s.get("title") or s.get("url") or "")
                url = str(s.get("url") or "")
                body_parts.append(_p_xml(f"• {lbl}" + (f" — {url}" if url and url != lbl else ""), color=pal["muted"]))

    header_xml = _build_header_xml(wm, pal)
    footer_xml = _build_footer_xml(include_footer, footer_text, wm, pal)

    rel_parts = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>']
    ct_overrides = [
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    ]
    sect_refs = []
    if header_xml:
        rel_parts.append('<Relationship Id="rIdHeader1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>')
        ct_overrides.append('<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>')
        sect_refs.append('<w:headerReference w:type="default" r:id="rIdHeader1"/>')
    if footer_xml:
        rel_parts.append('<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>')
        ct_overrides.append('<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>')
        sect_refs.append('<w:footerReference w:type="default" r:id="rIdFooter1"/>')
    for rid, zname, _ in media_files:
        rel_parts.append(f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/{os.path.basename(zname)}"/>')

    png_ct = '<Default Extension="png" ContentType="image/png"/>' if media_files else ""
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        f'<Default Extension="xml" ContentType="application/xml"/>{png_ct}{"".join(ct_overrides)}</Types>'
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        '</Relationships>'
    )
    doc_rels = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{"".join(rel_parts)}</Relationships>'
    bg_tag = f'<w:background w:color="{_hex(pal["surface"])}"/>' if is_dark_hex(pal["surface"]) else ""
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W_NS}" xmlns:r="{R_NS}" xmlns:wp="{WP_NS}" xmlns:a="{A_NS}" xmlns:pic="{PIC_NS}">'
        f'{bg_tag}<w:body>{"".join(body_parts)}<w:sectPr>{"".join(sect_refs)}</w:sectPr></w:body></w:document>'
    )

    tmp = atomic_path_fn(out_path)
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("[Content_Types].xml", content_types)
            zf.writestr("_rels/.rels", root_rels)
            zf.writestr("word/_rels/document.xml.rels", doc_rels)
            zf.writestr("word/styles.xml", _styles_xml(pal))
            if header_xml:
                zf.writestr("word/header1.xml", header_xml)
            if footer_xml:
                zf.writestr("word/footer1.xml", footer_xml)
            zf.writestr("word/document.xml", document_xml)
            for _, zip_name, png_bytes in media_files:
                zf.writestr(zip_name, png_bytes)
        os.replace(tmp, out_path)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise

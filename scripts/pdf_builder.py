#!/usr/bin/env python3
"""NEXUS PDF 2.0 Builder using reportlab + shared design_tokens."""

from __future__ import annotations

import io
import os
import re
from typing import Any, Dict, List

from design_tokens import contrast_fg, get_theme, render_chart_png


def _xml_escape(text: str) -> str:
    return str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _md_inline_to_rl(text: str) -> str:
    escaped = _xml_escape(text)
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", escaped)
    escaped = re.sub(r"\*(.+?)\*", r"<i>\1</i>", escaped)
    escaped = re.sub(r"`([^`]+)`", r'<font name="Courier">\1</font>', escaped)
    return escaped


def _truncate_word(text: str, max_len: int = 72) -> str:
    clean = str(text or "").strip()
    if len(clean) <= max_len:
        return clean
    cut = clean[:max_len].rsplit(" ", 1)[0].strip()
    return f"{cut or clean[:max_len].strip()}…"


def _register_pdf_unicode_font() -> str:
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    candidates = [
        ("NexusUnicode", r"C:\Windows\Fonts\segoeui.ttf"),
        ("NexusUnicode", r"C:\Windows\Fonts\arial.ttf"),
        ("NexusUnicode", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    ]
    for name, font_path in candidates:
        if os.path.isfile(font_path):
            try:
                pdfmetrics.registerFont(TTFont(name, font_path))
                return name
            except Exception:
                continue
    return "Helvetica"


def _render_diagram_png(spec: Dict[str, Any], pal: Dict[str, str]) -> bytes:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.patches import FancyBboxPatch

    lanes = spec.get("lanes") or []
    fig_h = max(2.2, 1.35 * max(1, len(lanes)))
    fig, ax = plt.subplots(figsize=(6.4, fig_h), dpi=180)
    fig.patch.set_facecolor(pal["surface"])
    ax.set_facecolor(pal["surface"])
    ax.set_xlim(0, 10)
    ax.set_ylim(0, max(1, len(lanes)) * 2)
    ax.axis("off")

    for li, lane in enumerate(lanes):
        y_center = (len(lanes) - 1 - li) * 2 + 1.0
        lane_color = str(lane.get("color") or pal["accent"])
        label = str(lane.get("label") or "")
        if label:
            ax.text(0.15, y_center + 0.62, label, fontsize=8.5, fontweight="bold", color=lane_color, va="center")
        nodes = lane.get("nodes") or []
        if not nodes:
            continue
        gap = 0.35
        box_w = (9.6 - gap * (len(nodes) - 1)) / len(nodes)
        for ni, node in enumerate(nodes):
            x = 0.2 + ni * (box_w + gap)
            fc = lane_color if node.get("highlight") else pal["surfaceAlt"]
            tc = contrast_fg(fc) if node.get("highlight") else pal["text"]
            rect = FancyBboxPatch((x, y_center - 0.38), box_w, 0.76, boxstyle="round,pad=0.05,rounding_size=0.12", facecolor=fc, edgecolor=lane_color, linewidth=1.2)
            ax.add_patch(rect)
            ax.text(x + box_w / 2, y_center + (0.08 if node.get("subtitle") else 0), str(node.get("title") or ""), fontsize=7.5, fontweight="bold", color=tc, ha="center", va="center")
            if node.get("subtitle"):
                ax.text(x + box_w / 2, y_center - 0.16, str(node["subtitle"]), fontsize=6.2, color=tc, ha="center", va="center", alpha=0.85)
            if ni < len(nodes) - 1:
                ax.annotate("", xy=(x + box_w + gap - 0.03, y_center), xytext=(x + box_w + 0.03, y_center), arrowprops={"arrowstyle": "->", "color": pal["muted"], "lw": 1.3})

    if spec.get("title"):
        ax.set_title(str(spec["title"]), fontsize=10, fontweight="bold", color=pal["primary"], pad=8)
    plt.tight_layout()
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=180, facecolor=pal["surface"])
    plt.close(fig)
    return buf.getvalue()


def render_pdf_bytes_v2(spec: Dict[str, Any]) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.platypus import Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    pal = get_theme(spec.get("theme"), spec.get("custom_palette"))
    font_name = _register_pdf_unicode_font()
    styles = getSampleStyleSheet()

    title_style = ParagraphStyle("NexusTitleV2", parent=styles["Title"], fontName=font_name, fontSize=22, leading=26, textColor=colors.HexColor(pal["primary"]), spaceAfter=8)
    subtitle_style = ParagraphStyle("NexusSubtitleV2", parent=styles["Normal"], fontName=font_name, fontSize=12, leading=16, textColor=colors.HexColor(pal["muted"]), spaceAfter=14)
    h_style = ParagraphStyle("NexusHeadingV2", parent=styles["Heading2"], fontName=font_name, fontSize=13.5, leading=17, textColor=colors.HexColor(pal["primary"]), spaceBefore=10, spaceAfter=5)
    body_style = ParagraphStyle("NexusBodyV2", parent=styles["Normal"], fontName=font_name, fontSize=10, leading=14, textColor=colors.HexColor(pal["text"]), spaceAfter=6)
    small_style = ParagraphStyle("NexusSmallV2", parent=styles["Normal"], fontName=font_name, fontSize=8.5, leading=11, textColor=colors.HexColor(pal["muted"]))

    cover = spec.get("cover") if isinstance(spec.get("cover"), dict) else None
    has_cover = bool(cover and cover.get("enabled", True))
    title_text = str(spec.get("title") or "").strip()
    footer_title = _truncate_word(title_text, 72)

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=44, rightMargin=44, topMargin=46, bottomMargin=46)

    def _draw_footer(canvas, _doc):
        canvas.saveState()
        # Paint page background so dark themes (e.g. midnight_dark) stay readable
        if pal["surface"].upper() not in ("#FFFFFF", "#FFF"):
            canvas.setFillColor(colors.HexColor(pal["surface"]))
            canvas.rect(0, 0, A4[0], A4[1], fill=1, stroke=0)
        if has_cover and _doc.page == 1:
            # Elegant cover edge bars
            canvas.setFillColor(colors.HexColor(pal["accent"]))
            canvas.rect(0, A4[1] - 10, A4[0], 10, fill=1, stroke=0)
            canvas.setFillColor(colors.HexColor(pal["primary"]))
            canvas.rect(0, 0, 12, A4[1], fill=1, stroke=0)
            canvas.setStrokeColor(colors.HexColor(pal["border"]))
            canvas.setLineWidth(0.6)
            canvas.line(44, 52, A4[0] - 44, 52)
            canvas.setFont(font_name, 8)
            canvas.setFillColor(colors.HexColor(pal["muted"]))
            canvas.drawString(44, 34, _truncate_word(str(cover.get("footer") or footer_title), 72))
            canvas.drawRightString(A4[0] - 44, 34, str(cover.get("date") or "").strip())
            canvas.restoreState()
            return
        canvas.setFillColor(colors.HexColor(pal["accent"]))
        canvas.rect(0, A4[1] - 3, A4[0], 3, fill=1, stroke=0)
        canvas.setStrokeColor(colors.HexColor(pal["border"]))
        canvas.setLineWidth(0.5)
        canvas.line(44, 38, A4[0] - 44, 38)
        canvas.setFont(font_name, 8)
        canvas.setFillColor(colors.HexColor(pal["muted"]))
        canvas.drawString(44, 24, footer_title)
        canvas.drawRightString(A4[0] - 44, 24, f"Strona {_doc.page}")
        canvas.restoreState()

    story: List[Any] = []
    if has_cover and cover:
        accent_bar = Table([[""]], colWidths=[A4[0] - 88], rowHeights=[6])
        accent_bar.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["accent"])),
            ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ]))
        kicker = cover.get("kicker") or cover.get("badge") or "RAPORT ANALITYCZNY"
        kicker_html = f"<font size='9' color='{pal['accent']}'><b>{_xml_escape(str(kicker).upper())}</b></font>"
        hero_rows: List[List[Any]] = [[Paragraph(kicker_html, small_style)]]
        if title_text:
            hero_rows.append([Paragraph(f"<font size='24' color='{contrast_fg(pal['primary'])}'><b>{_xml_escape(title_text)}</b></font>", ParagraphStyle("CoverT", parent=title_style, textColor=colors.HexColor(contrast_fg(pal["primary"])), fontSize=24, leading=29, spaceAfter=4))])
        if cover.get("subtitle"):
            sub_fg = "#CBD5E1" if pal["primary"].upper() not in ("#E2E8F0", "#F8FAFC", "#FFFFFF") else "#334155"
            hero_rows.append([Paragraph(f"<font size='12' color='{sub_fg}'>{_xml_escape(str(cover['subtitle']))}</font>", ParagraphStyle("CoverS", parent=subtitle_style, fontSize=12, leading=16, spaceAfter=0))])
        hero_panel = Table(hero_rows, colWidths=[A4[0] - 88])
        hero_panel.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["primary"])),
            ("LINEABOVE", (0, 0), (-1, 0), 5, colors.HexColor(pal["accent"])),
            ("LEFTPADDING", (0, 0), (-1, -1), 22), ("RIGHTPADDING", (0, 0), (-1, -1), 22),
            ("TOPPADDING", (0, 0), (-1, 0), 22), ("BOTTOMPADDING", (0, -1), (-1, -1), 24),
            ("TOPPADDING", (0, 1), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -2), 4),
        ]))
        story.extend([Spacer(1, 24), hero_panel, Spacer(1, 14), accent_bar, Spacer(1, 18)])

        # Metadata grid bar
        toc_headings: List[str] = []
        for h in (spec.get("headings") or []):
            hs = str(h).strip()
            if hs and hs not in toc_headings:
                toc_headings.append(hs)
        for s in (spec.get("sections") or []):
            if isinstance(s, dict) and str(s.get("type") or "").lower() == "heading":
                hs = str(s.get("text") or "").strip()
                if hs and hs not in toc_headings:
                    toc_headings.append(hs)

        meta_pairs = [
            ("AUTOR", str(cover.get("author") or "—").strip()),
            ("DATA", str(cover.get("date") or "—").strip()),
            ("MOTYW", str(spec.get("theme") or "executive_navy").strip()),
            ("SEKCJE", str(len(toc_headings) or len(spec.get("sections") or []))),
        ]
        meta_col_w = (A4[0] - 88 - 18) / 4
        meta_row = [
            Paragraph(
                f"<font size='7.5' color='{pal['muted']}'><b>{_xml_escape(lbl)}</b></font><br/>"
                f"<font size='9.5' color='{pal['text']}'><b>{_xml_escape(val)}</b></font>",
                small_style,
            )
            for lbl, val in meta_pairs
        ]
        meta_table = Table([meta_row], colWidths=[meta_col_w] * 4)
        meta_table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["surfaceAlt"])),
            ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor(pal["border"])),
            ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor(pal["border"])),
            ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 9), ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ]))
        story.extend([meta_table, Spacer(1, 20)])

        # Executive KPI preview on cover if available
        cover_kpis = list(spec.get("kpis") or [])
        if not cover_kpis:
            for s in (spec.get("sections") or []):
                if isinstance(s, dict) and str(s.get("type") or "").lower() == "kpi_row" and s.get("items"):
                    cover_kpis = list(s["items"])
                    break
        if cover_kpis:
            items = cover_kpis[:4]
            cw = (A4[0] - 88 - (len(items) - 1) * 8) / len(items)
            k_cells = []
            for k in items:
                lbl = _xml_escape(str(k.get("label") or ""))
                val = _xml_escape(str(k.get("value") or ""))
                delta = _xml_escape(str(k.get("delta") or ""))
                k_html = f"<font size='7.5' color='{pal['muted']}'>{lbl}</font><br/><font size='13' color='{pal['primary']}'><b>{val}</b></font>"
                if delta:
                    k_html += f"<br/><font size='7.5' color='{pal['accent']}'>{delta}</font>"
                k_cells.append(Paragraph(k_html, body_style))
            kt = Table([k_cells], colWidths=[cw] * len(items))
            kt.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["surfaceAlt"])),
                ("LINEABOVE", (0, 0), (-1, 0), 3, colors.HexColor(pal["accent"])),
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor(pal["border"])),
                ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 10), ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
            ]))
            story.extend([kt, Spacer(1, 20)])

        # Summary + Table of Contents card so page 1 is balanced and informative
        summary_text = str(cover.get("summary") or "").strip()
        if not summary_text:
            for p in (spec.get("paragraphs") or []):
                ps = str(p).strip()
                if len(ps) >= 30:
                    summary_text = _truncate_word(ps, 260)
                    break
        if toc_headings or summary_text:
            card_lines: List[str] = []
            if summary_text:
                card_lines.append(f"<font color='{pal['primary']}'><b>Podsumowanie wykonawcze</b></font><br/>{_md_inline_to_rl(summary_text)}")
            if toc_headings:
                if card_lines:
                    card_lines.append("")
                card_lines.append(f"<font color='{pal['primary']}'><b>Spis sekcji</b></font>")
                for idx, h in enumerate(toc_headings[:12], start=1):
                    card_lines.append(f"<font color='{pal['accent']}'><b>{idx:02d}.</b></font>  {_xml_escape(h)}")
            toc_table = Table([[Paragraph("<br/>".join(card_lines), body_style)]], colWidths=[A4[0] - 88])
            toc_table.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["surfaceAlt"])),
                ("LINEBEFORE", (0, 0), (0, -1), 4, colors.HexColor(pal["accent"])),
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor(pal["border"])),
                ("LEFTPADDING", (0, 0), (-1, -1), 16), ("RIGHTPADDING", (0, 0), (-1, -1), 16),
                ("TOPPADDING", (0, 0), (-1, -1), 14), ("BOTTOMPADDING", (0, 0), (-1, -1), 14),
            ]))
            story.append(toc_table)
        story.append(PageBreak())
    elif title_text:
        bar = Table([[""]], colWidths=[A4[0] - 88], rowHeights=[3])
        bar.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["accent"]))]))
        story.extend([Paragraph(_xml_escape(title_text), title_style), bar, Spacer(1, 10)])

    def _add_kpis(kpis: List[Dict[str, Any]]) -> None:
        if not kpis:
            return
        items = kpis[:4]
        col_w = (A4[0] - 88 - (len(items) - 1) * 8) / len(items)
        row_cells = []
        for k in items:
            lbl = _xml_escape(str(k.get("label") or ""))
            val = _xml_escape(str(k.get("value") or ""))
            delta = _xml_escape(str(k.get("delta") or ""))
            html = f"<font size='8' color='{pal['muted']}'>{lbl}</font><br/><font size='14' color='{pal['primary']}'><b>{val}</b></font>"
            if delta:
                html += f"<br/><font size='8' color='{pal['accent']}'>{delta}</font>"
            row_cells.append(Paragraph(html, body_style))
        t = Table([row_cells], colWidths=[col_w] * len(items))
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["surfaceAlt"])),
            ("LINEABOVE", (0, 0), (-1, 0), 3, colors.HexColor(pal["accent"])),
            ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor(pal["border"])),
            ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ]))
        story.append(KeepTogether([t, Spacer(1, 10)]))

    def _add_callout(c: Dict[str, Any]) -> None:
        stripe = pal.get(str(c.get("kind") or "insight").lower(), pal["accent"])
        c_title = _xml_escape(str(c.get("title") or "").strip())
        c_text = _md_inline_to_rl(str(c.get("text") or "").strip())
        html = f"<b><font color='{stripe}'>{c_title}</font></b><br/>{c_text}" if c_title else c_text
        t = Table([[Paragraph(html, body_style)]], colWidths=[A4[0] - 88])
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["surfaceAlt"])),
            ("LINEBEFORE", (0, 0), (0, -1), 4, colors.HexColor(stripe)),
            ("LEFTPADDING", (0, 0), (-1, -1), 12), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ]))
        story.append(KeepTogether([t, Spacer(1, 8)]))

    def _add_card_grid(sec: Dict[str, Any]) -> None:
        cards = (sec.get("cards") or [])[:3]
        if not cards:
            return
        col_w = (A4[0] - 88 - (len(cards) - 1) * 8) / len(cards)
        cells = []
        ts = [("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(pal["surfaceAlt"])), ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor(pal["border"])), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9), ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8)]
        for i, card in enumerate(cards):
            accent = str(card.get("color") or pal["accent"])
            ts.append(("LINEABOVE", (i, 0), (i, 0), 3, colors.HexColor(accent)))
            items_html = "<br/>".join(f"• {_md_inline_to_rl(str(it))}" for it in (card.get("items") or []))
            badge = f"<font size='7.5' color='{accent}'><b>{_xml_escape(str(card['badge']).upper())}</b></font><br/>" if card.get("badge") else ""
            cells.append(Paragraph(f"{badge}<b>{_xml_escape(str(card.get('title') or ''))}</b><br/>{items_html}", small_style))
        t = Table([cells], colWidths=[col_w] * len(cards))
        t.setStyle(TableStyle(ts))
        block = [t]
        if sec.get("caption"):
            block.append(Paragraph(_xml_escape(str(sec["caption"])), small_style))
        block.append(Spacer(1, 8))
        story.append(KeepTogether(block))

    def _add_table(tbl_rows: List[List[Any]]) -> None:
        if not tbl_rows:
            return
        data = [[Paragraph(_md_inline_to_rl(str(c if c is not None else "")), ParagraphStyle("TblHdr", parent=small_style, textColor=colors.HexColor(contrast_fg(pal["primary"])), fontSize=8.5)) if r_i == 0 else Paragraph(_md_inline_to_rl(str(c if c is not None else "")), ParagraphStyle("TblCell", parent=small_style, textColor=colors.HexColor(pal["text"]), fontSize=8.5)) for c in row] for r_i, row in enumerate(tbl_rows)]
        t = Table(data, repeatRows=1)
        ts = [("FONTNAME", (0, 0), (-1, -1), font_name), ("FONTSIZE", (0, 0), (-1, -1), 9), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(pal["primary"])), ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor(contrast_fg(pal["primary"]))), ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor(pal["border"])), ("LEFTPADDING", (0, 0), (-1, -1), 7), ("RIGHTPADDING", (0, 0), (-1, -1), 7), ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5), ("VALIGN", (0, 0), (-1, -1), "TOP")]
        for r in range(1, len(data)):
            if r % 2 == 0:
                ts.append(("BACKGROUND", (0, r), (-1, r), colors.HexColor(pal["surfaceAlt"])))
        t.setStyle(TableStyle(ts))
        story.extend([Spacer(1, 4), t, Spacer(1, 8)])

    if spec.get("kpis"):
        _add_kpis(spec["kpis"])
    for h in (spec.get("headings") or []):
        if str(h).strip():
            story.append(Paragraph(_xml_escape(str(h).strip()), h_style))
    for p in (spec.get("paragraphs") or []):
        story.append(Paragraph(_md_inline_to_rl(str(p)), body_style))
    for b in (spec.get("bullets") or []):
        story.append(Paragraph(_md_inline_to_rl(f"• {str(b).strip()}"), body_style))
    for c in (spec.get("callouts") or []):
        if isinstance(c, dict):
            _add_callout(c)
    for tbl in (spec.get("tables") or []):
        if isinstance(tbl, list) and tbl:
            _add_table(tbl)
    for chart in (spec.get("charts") or []):
        if isinstance(chart, dict):
            try:
                png = render_chart_png(chart, pal, width_in=6.2, height_in=3.1)
                story.extend([Spacer(1, 4), Image(io.BytesIO(png), width=A4[0] - 96, height=(A4[0] - 96) * 0.5), Spacer(1, 8)])
            except (ValueError, TypeError):
                continue

    for sec in (spec.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        stype = str(sec.get("type") or "").lower()
        if stype == "heading":
            story.append(Paragraph(_xml_escape(str(sec.get("text") or "")), h_style))
        elif stype == "paragraph":
            story.append(Paragraph(_md_inline_to_rl(str(sec.get("text") or "")), body_style))
        elif stype == "bullets":
            for b in (sec.get("items") or []):
                story.append(Paragraph(_md_inline_to_rl(f"• {str(b)}"), body_style))
        elif stype == "table":
            _add_table(sec.get("rows") or [])
        elif stype == "kpi_row":
            _add_kpis(sec.get("items") or [])
        elif stype == "callout":
            _add_callout(sec)
        elif stype == "card_grid":
            _add_card_grid(sec)
        elif stype == "chart":
            try:
                png = render_chart_png(sec, pal, width_in=6.2, height_in=3.1)
                story.extend([Spacer(1, 4), Image(io.BytesIO(png), width=A4[0] - 96, height=(A4[0] - 96) * 0.5), Spacer(1, 8)])
            except (ValueError, TypeError):
                continue
        elif stype == "diagram":
            png = _render_diagram_png(sec, pal)
            block: List[Any] = [Image(io.BytesIO(png), width=A4[0] - 96, height=(A4[0] - 96) * 0.44)]
            if sec.get("caption"):
                block.append(Paragraph(_xml_escape(str(sec["caption"])), small_style))
            block.append(Spacer(1, 8))
            story.append(KeepTogether(block))
        elif stype == "sources":
            story.append(Paragraph(_xml_escape(str(sec.get("heading") or "Źródła")), h_style))
            for item in (sec.get("items") or []):
                if isinstance(item, dict):
                    sid = str(item.get("id") or "").strip()
                    title = str(item.get("title") or "").strip()
                    url = str(item.get("url") or "").strip()
                    cit = str(item.get("citation") or "").strip()
                    prefix = f"[{_xml_escape(sid)}] " if sid else "• "
                    label = _xml_escape(title or cit or url)
                    if url:
                        link = f'<link href="{_xml_escape(url)}" color="#2563EB"><u>{_xml_escape(url)}</u></link>'
                        text = f"{prefix}{label} — {link}" if (title or cit) and (title or cit) != url else f"{prefix}{link}"
                    else:
                        text = f"{prefix}{label}"
                    story.append(Paragraph(text, small_style))
                else:
                    story.append(Paragraph(_xml_escape(f"• {item}"), small_style))
        elif stype == "page_break":
            story.append(PageBreak())

    if not story:
        story.append(Paragraph(" ", body_style))
    doc.build(story, onFirstPage=_draw_footer, onLaterPages=_draw_footer)
    return buf.getvalue()

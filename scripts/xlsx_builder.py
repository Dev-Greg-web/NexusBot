#!/usr/bin/env python3
"""NEXUS XLSX 2.0 Builder (Executive Dashboard + Formulas + Native Charts + Watermark)."""

from __future__ import annotations

import os
import re
from datetime import datetime
from typing import Any, Dict, List

from design_tokens import contrast_fg, get_theme, normalize_watermark

NUMBER_FORMATS = {
    "currency_pln": '#,##0.00 "PLN"',
    "currency_usd": '$#,##0.00',
    "currency_eur": '€#,##0.00',
    "percent": "0.0%",
    "number": "#,##0.00",
    "integer": "#,##0",
    "date": "yyyy-mm-dd",
}

_NUMERIC_STR_RE = re.compile(r"^[+-]?\d+(?:[.,]\d+)?$")


def _hex(color: str) -> str:
    return str(color or "#000000").lstrip("#").upper()


def _sanitize_cell(val: Any, allow_formulas: bool = False) -> Any:
    if allow_formulas or not isinstance(val, str):
        return val
    if _NUMERIC_STR_RE.match(val.strip()):
        return val
    if val and val[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + val
    return val


def _apply_print_setup(ws: Any, include_footer: bool, footer_text: str, wm: Dict[str, Any] | None) -> None:
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    if include_footer:
        ws.oddFooter.left.text = footer_text
        ws.oddFooter.right.text = "Strona &P / &N"
    if wm:
        pos = wm["position"]
        txt = wm["text"]
        if pos == "top_header":
            ws.oddHeader.center.text = txt
        elif pos == "corner_tl":
            ws.oddHeader.left.text = txt
        elif pos == "corner_tr":
            ws.oddHeader.right.text = txt
        elif pos == "corner_bl":
            ws.oddFooter.left.text = txt
        elif pos == "corner_br":
            ws.oddFooter.right.text = txt
        elif pos == "bottom_footer":
            ws.oddFooter.center.text = txt
        else:
            ws.oddHeader.center.text = txt


def _build_dashboard(wb: Any, spec: Dict[str, Any], pal: Dict[str, str]) -> Any:
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

    ws = wb.active
    ws.title = "Dashboard"
    ws.views.sheetView[0].showGridLines = False
    pri_fill = PatternFill(start_color=_hex(pal["primary"]), end_color=_hex(pal["primary"]), fill_type="solid")
    acc_fill = PatternFill(start_color=_hex(pal["accent"]), end_color=_hex(pal["accent"]), fill_type="solid")
    alt_fill = PatternFill(start_color=_hex(pal["surfaceAlt"]), end_color=_hex(pal["surfaceAlt"]), fill_type="solid")
    thin = Side(border_style="thin", color=_hex(pal["border"]))
    thick_top = Side(border_style="medium", color=_hex(pal["accent"]))
    kpi_border = Border(top=thick_top, left=thin, right=thin, bottom=thin)

    title = str(spec.get("title") or spec.get("topic") or "Raport Excel")
    ws.merge_cells("B2:I3")
    t_cell = ws["B2"]
    t_cell.value = title
    t_cell.fill = pri_fill
    t_cell.font = Font(size=18, bold=True, color=_hex(contrast_fg(pal["primary"])))
    t_cell.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[2].height = 24
    ws.row_dimensions[3].height = 24

    ws.merge_cells("B4:I4")
    s_cell = ws["B4"]
    s_cell.value = str(spec.get("subtitle") or "Podsumowanie wykonawcze i kluczowe wskaźniki")
    s_cell.fill = acc_fill
    s_cell.font = Font(size=10, italic=True, color="FFFFFF")
    s_cell.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[4].height = 20

    kpis = (spec.get("kpis") or [])[:4]
    if kpis:
        for i, k in enumerate(kpis):
            c_start = 2 + i * 2
            ws.merge_cells(start_row=6, start_column=c_start, end_row=6, end_column=c_start + 1)
            ws.merge_cells(start_row=7, start_column=c_start, end_row=7, end_column=c_start + 1)
            lbl = ws.cell(row=6, column=c_start, value=str(k.get("label") or "").upper())
            lbl.font = Font(size=8, bold=True, color=_hex(pal["muted"]))
            lbl.fill = alt_fill
            lbl.alignment = Alignment(horizontal="center", vertical="center")
            lbl.border = kpi_border
            val = ws.cell(row=7, column=c_start, value=str(k.get("value") or ""))
            val.font = Font(size=14, bold=True, color=_hex(pal["primary"]))
            val.fill = alt_fill
            val.alignment = Alignment(horizontal="center", vertical="center")
            val.border = Border(left=thin, right=thin, bottom=thin)
        ws.row_dimensions[6].height = 18
        ws.row_dimensions[7].height = 28

    notes = [str(p) for p in (spec.get("paragraphs") or [])[:4]]
    if notes:
        ws.merge_cells("B9:I9")
        nh = ws["B9"]
        nh.value = "KLUCZOWE WNIOSKI"
        nh.font = Font(size=10, bold=True, color=_hex(pal["primary"]))
        for idx, note in enumerate(notes, start=10):
            ws.merge_cells(f"B{idx}:I{idx}")
            nc = ws[f"B{idx}"]
            nc.value = f"• {note}"
            nc.font = Font(size=9.5, color=_hex(pal["text"]))
            nc.alignment = Alignment(wrap_text=True, vertical="center")
            ws.row_dimensions[idx].height = 22

    for col in "ABCDEFGHI":
        ws.column_dimensions[col].width = 16
    ws.column_dimensions["A"].width = 3
    return ws


def write_xlsx_v2(out_path: str, spec: Dict[str, Any], atomic_path_fn) -> int:
    import openpyxl
    from openpyxl.chart import BarChart, LineChart, PieChart, Reference
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    pal = get_theme(spec.get("theme"), spec.get("custom_palette"))
    wm = normalize_watermark(spec)
    allow_formulas = bool(spec.get("allow_formulas", False))
    include_sources = bool(spec.get("includeSources", True))
    include_footer = bool(spec.get("includeFooter", True))
    if wm and wm["position"] == "bottom_footer" and wm["replaceFooter"]:
        include_footer = False
    title = str(spec.get("title") or spec.get("topic") or "Raport")
    footer_text = str(spec.get("footerText") or "").strip() or f"{title} — {datetime.now().strftime('%m/%Y')}"

    hdr_fill = PatternFill(start_color=_hex(pal["primary"]), end_color=_hex(pal["primary"]), fill_type="solid")
    hdr_font = Font(bold=True, color=_hex(contrast_fg(pal["primary"])))
    alt_fill = PatternFill(start_color=_hex(pal["surfaceAlt"]), end_color=_hex(pal["surfaceAlt"]), fill_type="solid")
    thin_side = Side(border_style="thin", color=_hex(pal["border"]))
    border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    wb = openpyxl.Workbook()
    want_dashboard = bool(spec.get("dashboard") or spec.get("kpis") or spec.get("xlsxScope") in ("standard", "full"))
    sheets = spec.get("sheets") or []
    if not sheets:
        raw_tables = spec.get("tables") or []
        if raw_tables and isinstance(raw_tables[0], dict):
            sheets = raw_tables
        else:
            sheets = [{
                "name": "Dane" if want_dashboard else "Sheet1",
                "headers": spec.get("headers") or [],
                "rows": spec.get("rows") or [],
                "columnFormats": spec.get("columnFormats") or [],
                "summaryRow": spec.get("summaryRow") or [],
                "charts": spec.get("charts") or [],
            }]

    dash_ws = _build_dashboard(wb, spec, pal) if want_dashboard else None
    if dash_ws:
        _apply_print_setup(dash_ws, include_footer, footer_text, wm)

    for idx, s in enumerate(sheets):
        ws = wb.active if (idx == 0 and not want_dashboard) else wb.create_sheet()
        ws.title = str(s.get("name") or f"Arkusz{idx + 1}")[:31]
        headers = s.get("headers") or []
        rows = s.get("rows") or []
        col_formats = s.get("columnFormats") or spec.get("columnFormats") or []
        summary_row = s.get("summaryRow") or spec.get("summaryRow") or []
        charts = s.get("charts") or (spec.get("charts") if idx == 0 else []) or []

        if headers:
            ws.append([_sanitize_cell(c, allow_formulas) for c in headers])
            ws.row_dimensions[1].height = 24
            for col_i in range(1, len(headers) + 1):
                cell = ws.cell(row=1, column=col_i)
                cell.fill = hdr_fill
                cell.font = hdr_font
                cell.alignment = Alignment(horizontal="center", vertical="center")
                cell.border = border
            ws.freeze_panes = "A2"

        start_data_row = 2 if headers else 1
        for r_offset, row in enumerate(rows):
            ws.append([_sanitize_cell(c, allow_formulas) for c in row])
            r_num = start_data_row + r_offset
            for c_i in range(1, len(row) + 1):
                cell = ws.cell(row=r_num, column=c_i)
                cell.border = border
                if r_offset % 2 == 1:
                    cell.fill = alt_fill
                fmt_key = col_formats[c_i - 1] if c_i - 1 < len(col_formats) else None
                if fmt_key and fmt_key in NUMBER_FORMATS:
                    cell.number_format = NUMBER_FORMATS[fmt_key]

        last_data_row = start_data_row + len(rows) - 1
        max_cols = max([len(headers)] + [len(r) for r in rows] + [0])

        if headers and max_cols > 0 and last_data_row >= 1:
            ws.auto_filter.ref = f"A1:{get_column_letter(max_cols)}{max(1, last_data_row)}"

        if summary_row and rows:
            s_row = last_data_row + 1
            for c_i, op in enumerate(summary_row, start=1):
                col_letter = get_column_letter(c_i)
                cell = ws.cell(row=s_row, column=c_i)
                op_upper = str(op or "").upper()
                if op_upper in ("SUM", "AVERAGE", "COUNT", "MIN", "MAX"):
                    cell.value = f"={op_upper}({col_letter}{start_data_row}:{col_letter}{last_data_row})"
                elif op:
                    cell.value = _sanitize_cell(str(op), False)
                cell.font = Font(bold=True, color=_hex(pal["primary"]))
                cell.fill = alt_fill
                cell.border = border
                fmt_key = col_formats[c_i - 1] if c_i - 1 < len(col_formats) else None
                if fmt_key and fmt_key in NUMBER_FORMATS:
                    cell.number_format = NUMBER_FORMATS[fmt_key]

        for c_i in range(1, max_cols + 1):
            col_letter = get_column_letter(c_i)
            max_len = 10
            for r_i in range(1, max(1, last_data_row) + 1):
                val = ws.cell(row=r_i, column=c_i).value
                if val is not None:
                    max_len = max(max_len, len(str(val)))
            ws.column_dimensions[col_letter].width = min(44, max_len + 4)

        for c_idx, ch in enumerate(charts):
            if not isinstance(ch, dict) or not rows or max_cols < 2:
                continue
            ctype = str(ch.get("type") or ch.get("chartType") or "bar").lower()
            val_col = max(1, min(max_cols, int(ch.get("valueCol") or 2)))
            cat_col = max(1, min(max_cols, int(ch.get("categoryCol") or 1)))
            chart_obj = PieChart() if ctype in ("pie", "donut") else LineChart() if ctype == "line" else BarChart()
            chart_obj.title = str(ch.get("title") or "Wykres")
            data_ref = Reference(ws, min_col=val_col, min_row=1 if headers else start_data_row, max_row=last_data_row)
            cats_ref = Reference(ws, min_col=cat_col, min_row=start_data_row, max_row=last_data_row)
            chart_obj.add_data(data_ref, titles_from_data=bool(headers))
            chart_obj.set_categories(cats_ref)
            target_ws = dash_ws if (dash_ws is not None and c_idx == 0) else ws
            anchor = f"B{15 + c_idx * 15}" if target_ws is dash_ws else f"{get_column_letter(max_cols + 2)}{2 + c_idx * 16}"
            target_ws.add_chart(chart_obj, anchor)

        _apply_print_setup(ws, include_footer, footer_text, wm)

    if include_sources and spec.get("sources"):
        src_ws = wb.create_sheet("Źródła")
        src_ws.append(["ID", "Tytuł", "URL"])
        for col_i in range(1, 4):
            c = src_ws.cell(row=1, column=col_i)
            c.fill = hdr_fill
            c.font = hdr_font
            c.border = border
        for i, src in enumerate(spec["sources"], start=1):
            if isinstance(src, dict):
                src_ws.append([str(src.get("id") or i), _sanitize_cell(str(src.get("title") or ""), False), _sanitize_cell(str(src.get("url") or ""), False)])
        src_ws.column_dimensions["A"].width = 8
        src_ws.column_dimensions["B"].width = 48
        src_ws.column_dimensions["C"].width = 56
        _apply_print_setup(src_ws, include_footer, footer_text, wm)

    tmp = atomic_path_fn(out_path)
    try:
        wb.save(tmp)
        os.replace(tmp, out_path)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    return len(wb.sheetnames)

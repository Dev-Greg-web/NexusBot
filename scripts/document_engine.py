#!/usr/bin/env python3
"""NEXUS Native Document Engine (DOCX, PDF, XLSX).

Subcommands:
  create   Create a new DOCX, PDF, or XLSX file from a JSON spec.
  read     Read and validate an existing DOCX, PDF, or XLSX file.
  edit     Edit an existing DOCX, PDF, or XLSX file atomically.

DOCX uses pure stdlib zipfile + xml.etree.ElementTree (no python-docx required).
PDF uses reportlab (write, with Windows TrueType Unicode font) + pypdf (read/merge).
XLSX uses openpyxl.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import sys
import tempfile
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, List, Optional

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
CONTENT_TYPES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"""
ROOT_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""
DOC_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""
STYLES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
</w:styles>"""


def _xml_escape(text: str) -> str:
    return (
        str(text)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def _atomic_write_path(target_path: str) -> str:
    target = os.path.abspath(target_path)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".nexus-doc-", suffix=Path(target).suffix, dir=os.path.dirname(target))
    os.close(fd)
    return tmp_path


def _docx_paragraph_xml(text: str, style: Optional[str] = None, bold: bool = False) -> str:
    ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    rpr = "<w:rPr><w:b/></w:rPr>" if bold else ""
    return f'<w:p>{ppr}<w:r>{rpr}<w:t xml:space="preserve">{_xml_escape(text)}</w:t></w:r></w:p>'


def _docx_table_xml(rows: List[List[Any]]) -> str:
    if not rows:
        return ""
    tr_xml = []
    for r_idx, row in enumerate(rows):
        tc_xml = []
        for cell in row:
            bold = r_idx == 0
            tc_xml.append(f'<w:tc>{_docx_paragraph_xml(str(cell if cell is not None else ""), bold=bold)}</w:tc>')
        tr_xml.append(f'<w:tr>{"".join(tc_xml)}</w:tr>')
    return f'<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>{"".join(tr_xml)}</w:tbl>'


def _write_docx_from_parts(out_path: str, body_xml: str) -> None:
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W_NS}"><w:body>{body_xml}<w:sectPr/></w:body></w:document>'
    )
    tmp = _atomic_write_path(out_path)
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("[Content_Types].xml", CONTENT_TYPES_XML)
            zf.writestr("_rels/.rels", ROOT_RELS_XML)
            zf.writestr("word/_rels/document.xml.rels", DOC_RELS_XML)
            zf.writestr("word/styles.xml", STYLES_XML)
            zf.writestr("word/document.xml", document_xml)
        os.replace(tmp, out_path)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise


def _build_docx_body(spec: Dict[str, Any]) -> str:
    parts: List[str] = []
    title = str(spec.get("title") or "").strip()
    if title:
        parts.append(_docx_paragraph_xml(title, style="Title", bold=True))
    for heading in (spec.get("headings") or []):
        if str(heading).strip():
            parts.append(_docx_paragraph_xml(str(heading).strip(), style="Heading1", bold=True))
    for para in (spec.get("paragraphs") or []):
        parts.append(_docx_paragraph_xml(str(para)))
    for bullet in (spec.get("bullets") or []):
        parts.append(_docx_paragraph_xml(f"• {str(bullet).strip()}"))
    for table in (spec.get("tables") or []):
        if isinstance(table, list) and table:
            parts.append(_docx_table_xml(table))
    return "".join(parts)


def docx_create(out_path: str, spec: Dict[str, Any]) -> Dict[str, Any]:
    from docx_builder import write_docx_v2
    write_docx_v2(out_path, spec, _atomic_write_path)
    return {"ok": True, "format": "docx", "path": os.path.abspath(out_path), "bytes": os.path.getsize(out_path)}


def _check_approved_dir(file_path: str) -> None:
    raw = os.environ.get("NEXUS_APPROVED_DIRS", "").strip()
    if not raw:
        return
    target = os.path.realpath(os.path.abspath(file_path))
    allowed = [os.path.realpath(os.path.abspath(p.strip())) for p in raw.split(os.pathsep) if p.strip()]
    if not any(target == base or target.startswith(base + os.sep) for base in allowed):
        raise PermissionError(f"Path '{target}' is outside NEXUS_APPROVED_DIRS.")


def docx_read(file_path: str) -> Dict[str, Any]:
    _check_approved_dir(file_path)
    if not zipfile.is_zipfile(file_path):
        return {"ok": False, "code": "INVALID_DOCX_OOXML", "error": "File is not a valid ZIP/OOXML .docx archive."}
    with zipfile.ZipFile(file_path, "r") as zf:
        if "word/document.xml" not in zf.namelist():
            return {"ok": False, "code": "INVALID_DOCX_OOXML", "error": "Missing word/document.xml inside .docx archive."}
        root = ET.fromstring(_safe_zip_read(zf, "word/document.xml"))
    ns = {"w": W_NS}
    paragraphs: List[str] = []
    for p in root.findall(".//w:body/w:p", ns):
        txt = "".join(t.text or "" for t in p.findall(".//w:t", ns)).strip()
        if txt:
            paragraphs.append(txt)
    tables: List[List[List[str]]] = []
    for tbl in root.findall(".//w:body/w:tbl", ns):
        rows: List[List[str]] = []
        for tr in tbl.findall("./w:tr", ns):
            cells = ["".join(t.text or "" for t in tc.findall(".//w:t", ns)).strip() for tc in tr.findall("./w:tc", ns)]
            rows.append(cells)
        tables.append(rows)
    return {
        "ok": True,
        "format": "docx",
        "path": os.path.abspath(file_path),
        "bytes": os.path.getsize(file_path),
        "paragraphs": paragraphs,
        "tables": tables,
        "text": "\n".join(paragraphs),
    }


def docx_edit(file_path: str, spec: Dict[str, Any]) -> Dict[str, Any]:
    _check_approved_dir(file_path)
    check = docx_read(file_path)
    if not check.get("ok"):
        return check
    from docx_xml_edit import docx_edit_xml
    return docx_edit_xml(file_path, spec, _atomic_write_path, _safe_zip_read)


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


def _render_pdf_bytes(spec: Dict[str, Any]) -> bytes:
    from pdf_builder import render_pdf_bytes_v2
    return render_pdf_bytes_v2(spec)


def pdf_create(out_path: str, spec: Dict[str, Any]) -> Dict[str, Any]:
    requested_engine = str(spec.get("engine") or "playwright").strip().lower()
    if not requested_engine or requested_engine == "auto":
        requested_engine = "playwright"
    engine_used = "reportlab"
    overflows: List[Dict[str, Any]] = []
    warnings: List[str] = []
    fallback_used = False
    if requested_engine == "playwright":
        try:
            from pdf_playwright_builder import render_pdf_playwright_bytes
            data, overflows = render_pdf_playwright_bytes(spec)
            engine_used = "playwright"
        except Exception as exc:
            fallback_used = True
            warnings.append(f"Playwright PDF engine unavailable; used emergency reportlab fallback ({exc}).")
            data = _render_pdf_bytes(spec)
    else:
        data = _render_pdf_bytes(spec)
    tmp = _atomic_write_path(out_path)
    try:
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, out_path)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    result: Dict[str, Any] = {
        "ok": True,
        "format": "pdf",
        "engine": engine_used,
        "path": os.path.abspath(out_path),
        "bytes": os.path.getsize(out_path),
    }
    if fallback_used:
        result["fallbackUsed"] = True
    if warnings:
        result["warnings"] = warnings
    if engine_used == "playwright":
        result["overflows"] = overflows
    return result


def pdf_read(file_path: str) -> Dict[str, Any]:
    with open(file_path, "rb") as f:
        header = f.read(5)
    if header != b"%PDF-":
        return {"ok": False, "code": "INVALID_PDF", "error": "File does not start with %PDF- header."}
    from pypdf import PdfReader
    reader = PdfReader(file_path)
    pages = [(page.extract_text() or "").strip() for page in reader.pages]
    return {
        "ok": True,
        "format": "pdf",
        "path": os.path.abspath(file_path),
        "bytes": os.path.getsize(file_path),
        "pageCount": len(pages),
        "pages": pages,
        "text": "\n\n".join(pages),
    }


def pdf_edit(file_path: str, spec: Dict[str, Any]) -> Dict[str, Any]:
    check = pdf_read(file_path)
    if not check.get("ok"):
        return check
    if spec.get("replace_text"):
        return {
            "ok": False,
            "code": "UNSUPPORTED_PDF_OPERATION",
            "error": "In-place replace_text is not supported for PDF files. Use append_paragraphs or replace_content: true.",
        }
    if spec.get("replace_content") is True:
        return pdf_create(file_path, spec)
    appended = [str(p) for p in (spec.get("append_paragraphs") or []) if str(p).strip()]
    if not appended:
        return {
            "ok": False,
            "code": "NO_EDIT_OPERATIONS",
            "error": "No PDF edit operations applied. Provide non-empty append_paragraphs or replace_content: true.",
        }
    from pypdf import PdfReader, PdfWriter
    writer = PdfWriter()
    for page in PdfReader(file_path).pages:
        writer.add_page(page)
    extra_bytes = _render_pdf_bytes({"paragraphs": appended})
    for page in PdfReader(io.BytesIO(extra_bytes)).pages:
        writer.add_page(page)
    tmp = _atomic_write_path(file_path)
    try:
        with open(tmp, "wb") as f:
            writer.write(f)
        os.replace(tmp, file_path)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    return {"ok": True, "format": "pdf", "path": os.path.abspath(file_path), "bytes": os.path.getsize(file_path), "pageCount": len(writer.pages)}


import re as _re

_CELL_REF_RE = _re.compile(r"^[A-Za-z]{1,3}[1-9][0-9]{0,6}$")


def _safe_zip_read(zf: zipfile.ZipFile, name: str, max_bytes: int = 25 * 1024 * 1024) -> bytes:
    info = zf.getinfo(name)
    if info.file_size > max_bytes:
        raise ValueError(f"ZIP entry '{name}' exceeds max allowed size ({info.file_size} > {max_bytes}).")
    data = zf.read(info)
    if len(data) > max_bytes:
        raise ValueError(f"Decompressed ZIP entry '{name}' exceeds max allowed size.")
    return data


_NUMERIC_STR_RE = _re.compile(r"^[+-]?\d+(?:[.,]\d+)?$")


def _sanitize_xlsx_cell(val: Any, allow_formulas: bool = False) -> Any:
    if allow_formulas or not isinstance(val, str):
        return val
    if _NUMERIC_STR_RE.match(val.strip()):
        return val
    if val and val[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + val
    return val


def xlsx_create(out_path: str, spec: Dict[str, Any]) -> Dict[str, Any]:
    from xlsx_builder import write_xlsx_v2
    sheet_count = write_xlsx_v2(out_path, spec, _atomic_write_path)
    return {"ok": True, "format": "xlsx", "path": os.path.abspath(out_path), "bytes": os.path.getsize(out_path), "sheetCount": sheet_count}


def xlsx_read(file_path: str) -> Dict[str, Any]:
    if not zipfile.is_zipfile(file_path):
        return {"ok": False, "code": "INVALID_XLSX", "error": "File is not a valid ZIP/OOXML .xlsx workbook."}
    import openpyxl
    wb = openpyxl.load_workbook(file_path, data_only=True)
    sheets: Dict[str, List[List[Any]]] = {}
    for name in wb.sheetnames:
        ws = wb[name]
        sheets[name] = [[cell for cell in row] for row in ws.iter_rows(values_only=True)]
    return {"ok": True, "format": "xlsx", "path": os.path.abspath(file_path), "bytes": os.path.getsize(file_path), "sheetNames": wb.sheetnames, "sheets": sheets}


def xlsx_edit(file_path: str, spec: Dict[str, Any]) -> Dict[str, Any]:
    if not zipfile.is_zipfile(file_path):
        return {"ok": False, "code": "INVALID_XLSX", "error": "File is not a valid ZIP/OOXML .xlsx workbook."}
    if spec.get("replace_text"):
        return {
            "ok": False,
            "code": "UNSUPPORTED_XLSX_OPERATION",
            "error": "replace_text is not supported for XLSX files. Use updates or append_rows.",
        }
    updates = [upd for upd in (spec.get("updates") or []) if isinstance(upd, dict) and upd.get("cell")]
    append_rows = list(spec.get("append_rows") or [])
    if not updates and not append_rows:
        return {
            "ok": False,
            "code": "NO_EDIT_OPERATIONS",
            "error": "No XLSX edit operations applied. Provide updates or append_rows.",
        }
    import openpyxl
    wb = openpyxl.load_workbook(file_path)
    sheet_name = str(spec.get("sheet") or wb.sheetnames[0])
    ws = wb[sheet_name] if sheet_name in wb.sheetnames else wb.create_sheet(sheet_name[:31])
    allow_formulas = bool(spec.get("allow_formulas", False))
    for upd in updates:
        cell_ref = str(upd["cell"]).strip()
        if not _CELL_REF_RE.match(cell_ref):
            return {"ok": False, "code": "INVALID_CELL_REF", "error": f"Invalid cell reference: '{cell_ref}'."}
        ws[cell_ref] = _sanitize_xlsx_cell(upd.get("value"), allow_formulas)
    for row in append_rows:
        ws.append([_sanitize_xlsx_cell(c, allow_formulas) for c in row])
    tmp = _atomic_write_path(file_path)
    try:
        wb.save(tmp)
        os.replace(tmp, file_path)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    return {"ok": True, "format": "xlsx", "path": os.path.abspath(file_path), "bytes": os.path.getsize(file_path), "sheetNames": wb.sheetnames}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["create", "read", "edit"])
    parser.add_argument("--spec", required=True)
    args = parser.parse_args()
    with open(args.spec, "r", encoding="utf-8") as f:
        payload = json.load(f)
    fmt = str(payload.get("format") or "").lower().lstrip(".")
    file_path = str(payload.get("path") or "")
    try:
        if args.action == "create":
            if fmt == "docx":
                res = docx_create(file_path, payload)
            elif fmt == "pdf":
                res = pdf_create(file_path, payload)
            elif fmt == "xlsx":
                res = xlsx_create(file_path, payload)
            else:
                res = {"ok": False, "error": f"Unsupported format: {fmt}"}
        elif args.action == "read":
            if fmt == "docx":
                res = docx_read(file_path)
            elif fmt == "pdf":
                res = pdf_read(file_path)
            elif fmt == "xlsx":
                res = xlsx_read(file_path)
            else:
                res = {"ok": False, "error": f"Unsupported format: {fmt}"}
        else:
            if fmt == "docx":
                res = docx_edit(file_path, payload)
            elif fmt == "pdf":
                res = pdf_edit(file_path, payload)
            elif fmt == "xlsx":
                res = xlsx_edit(file_path, payload)
            else:
                res = {"ok": False, "error": f"Unsupported format: {fmt}"}
    except Exception as exc:
        res = {"ok": False, "error": str(exc)}
    print(json.dumps(res, ensure_ascii=False, default=str))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())

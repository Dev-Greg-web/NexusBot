"""Safe XML-aware DOCX editing helper for document_engine.py.

Operates strictly on `<w:t>` text nodes within each `<w:p>` paragraph so
`replace_text` can never corrupt XML tag names, attributes, or namespaces, and
properly matches phrases split across multiple `<w:r><w:t>` runs.
"""
import os
import re
import zipfile
import xml.etree.ElementTree as ET
from typing import Any, Dict, List

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
W_T = f"{{{W_NS}}}t"
W_P = f"{{{W_NS}}}p"
W_R = f"{{{W_NS}}}r"
W_BODY = f"{{{W_NS}}}body"
W_SECTPR = f"{{{W_NS}}}sectPr"


def _register_namespaces_from_xml(xml_bytes: bytes) -> None:
    text = xml_bytes.decode("utf-8", errors="ignore")
    for prefix, uri in re.findall(r'xmlns:([A-Za-z0-9_.-]+)="([^"]+)"', text):
        try:
            ET.register_namespace(prefix, uri)
        except ValueError:
            continue
    ET.register_namespace("w", W_NS)


def _set_text_preserve(elem: ET.Element, text: str) -> None:
    elem.text = text
    if text != text.strip() or "  " in text:
        elem.set(XML_SPACE, "preserve")


def _replace_in_paragraph(para: ET.Element, find_str: str, replace_str: str) -> int:
    t_nodes = list(para.iter(W_T))
    if not t_nodes or not find_str:
        return 0

    texts = [node.text or "" for node in t_nodes]
    full = "".join(texts)
    if find_str not in full:
        return 0

    # Build character offsets for each <w:t> node
    spans: List[tuple[int, int]] = []
    pos = 0
    for s in texts:
        spans.append((pos, pos + len(s)))
        pos += len(s)

    count = 0
    search_from = 0
    matches: List[tuple[int, int]] = []
    while True:
        idx = full.find(find_str, search_from)
        if idx == -1:
            break
        matches.append((idx, idx + len(find_str)))
        count += 1
        search_from = idx + len(find_str)

    # Apply replacements from end to start so earlier offsets remain valid
    for m_start, m_end in reversed(matches):
        first_idx = -1
        last_idx = -1
        for i, (s_start, s_end) in enumerate(spans):
            if s_end <= m_start or s_start >= m_end:
                continue
            if first_idx == -1:
                first_idx = i
            last_idx = i
        if first_idx == -1:
            continue
        if first_idx == last_idx:
            s_start, _ = spans[first_idx]
            cur = texts[first_idx]
            texts[first_idx] = cur[: m_start - s_start] + replace_str + cur[m_end - s_start :]
        else:
            f_start, _ = spans[first_idx]
            l_start, _ = spans[last_idx]
            texts[first_idx] = texts[first_idx][: m_start - f_start] + replace_str
            for mid in range(first_idx + 1, last_idx):
                texts[mid] = ""
            texts[last_idx] = texts[last_idx][m_end - l_start :]
        # Recompute spans for any earlier match on the same paragraph
        pos = 0
        spans = []
        for s in texts:
            spans.append((pos, pos + len(s)))
            pos += len(s)

    for node, new_text in zip(t_nodes, texts):
        if (node.text or "") != new_text:
            _set_text_preserve(node, new_text)

    return count


def _make_paragraph_element(text: str) -> ET.Element:
    p = ET.Element(W_P)
    r = ET.SubElement(p, W_R)
    t = ET.SubElement(r, W_T)
    _set_text_preserve(t, text)
    return p


def _default_safe_zip_read(zf: zipfile.ZipFile, name: str, max_bytes: int = 25 * 1024 * 1024) -> bytes:
    info = zf.getinfo(name)
    if info.file_size > max_bytes:
        raise ValueError(f"ZIP entry '{name}' exceeds max allowed size ({info.file_size} > {max_bytes}).")
    data = zf.read(info)
    if len(data) > max_bytes:
        raise ValueError(f"Decompressed ZIP entry '{name}' exceeds max allowed size.")
    return data


def docx_edit_xml(file_path: str, spec: Dict[str, Any], atomic_write_path, safe_zip_read=None) -> Dict[str, Any]:
    reader = safe_zip_read or _default_safe_zip_read
    with zipfile.ZipFile(file_path, "r") as zf:
        entries = {name: reader(zf, name) for name in zf.namelist()}

    if "word/document.xml" not in entries:
        return {"ok": False, "code": "INVALID_DOCX", "error": "Missing word/document.xml in DOCX archive."}

    raw_xml = entries["word/document.xml"]
    _register_namespaces_from_xml(raw_xml)
    try:
        root = ET.fromstring(raw_xml)
    except ET.ParseError as exc:
        return {"ok": False, "code": "INVALID_DOCX_XML", "error": f"Existing word/document.xml is malformed: {exc}"}

    raw_replacements = [
        rep for rep in (spec.get("replace_text") or [])
        if isinstance(rep, dict) and str(rep.get("find") or "") != ""
    ]
    appended = [str(p) for p in (spec.get("append_paragraphs") or []) if str(p).strip()]

    if not raw_replacements and not appended:
        return {
            "ok": False,
            "code": "NO_EDIT_OPERATIONS",
            "error": "No edit operations supplied (provide non-empty replace_text or append_paragraphs).",
        }

    paragraphs = list(root.iter(W_P))
    total_replacements = 0
    rule_results: List[Dict[str, Any]] = []
    unmatched: List[str] = []

    for rep in raw_replacements:
        find_str = str(rep["find"])
        replace_str = str(rep.get("replace", ""))
        matched = 0
        for para in paragraphs:
            matched += _replace_in_paragraph(para, find_str, replace_str)
        total_replacements += matched
        rule_results.append({"find": find_str, "count": matched})
        if matched == 0:
            unmatched.append(find_str)

    if unmatched:
        return {
            "ok": False,
            "code": "TEXT_NOT_FOUND",
            "error": f"Text not found in DOCX document: {', '.join(repr(u) for u in unmatched)}.",
            "unmatched": unmatched,
            "replacements": rule_results,
            "replacementsMade": total_replacements,
        }

    if appended:
        body = root.find(W_BODY)
        if body is None:
            return {"ok": False, "code": "INVALID_DOCX", "error": "Missing w:body element in DOCX document."}
        sect_pr = body.find(W_SECTPR)
        insert_at = list(body).index(sect_pr) if sect_pr is not None else len(list(body))
        for offset, text in enumerate(appended):
            body.insert(insert_at + offset, _make_paragraph_element(text))

    new_xml = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    # Verify serialized XML is strictly well-formed before replacing the file
    ET.fromstring(new_xml)
    entries["word/document.xml"] = new_xml

    tmp = atomic_write_path(file_path)
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for name, data in entries.items():
                zf.writestr(name, data)
        os.replace(tmp, file_path)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise

    return {
        "ok": True,
        "format": "docx",
        "path": os.path.abspath(file_path),
        "bytes": os.path.getsize(file_path),
        "replacementsMade": total_replacements,
        "replacements": rule_results,
        "appendedParagraphs": len(appended),
    }

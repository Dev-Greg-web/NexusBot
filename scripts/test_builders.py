#!/usr/bin/env python3
"""Unit tests for Etap 5 document builders (PDF, DOCX, XLSX)."""

import os
import sys
import unittest
import xml.etree.ElementTree as ET

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import docx_builder
import pdf_builder
import xlsx_builder
import document_engine


class TestEtap5Builders(unittest.TestCase):
    def test_pdf_polish_bold_italic(self):
        data = pdf_builder.render_pdf_bytes_v2({
            "title": "Raport zażółć gęślą jaźń",
            "paragraphs": ["Tekst z polskimi znakami: ąćęłńóśźż ĄĆĘŁŃÓŚŹŻ."],
            "kpis": [{"label": "Zysk", "value": "1 234 zł", "delta": "+12%"}],
        })
        self.assertTrue(data.startswith(b"%PDF-"))
        self.assertGreater(len(data), 1000)

    def test_docx_kpis_and_table_grid(self):
        pal = docx_builder.get_theme("corporate_navy")
        kpi_xml = docx_builder._kpis_xml(
            [{"label": "Przychód", "value": "100 zł", "delta": "+5%"}],
            pal,
        )
        self.assertIn("<w:tblGrid>", kpi_xml)
        self.assertIn("<w:gridCol", kpi_xml)
        self.assertNotIn("\n", kpi_xml)
        # Ensure well-formed XML when wrapped with namespace
        wrapped = f'<root xmlns:w="{docx_builder.W_NS}">{kpi_xml}</root>'
        ET.fromstring(wrapped)

        tbl_xml = docx_builder._table_xml([["Col1", "Col2"], ["A", "B"]], pal)
        self.assertIn("<w:tblGrid>", tbl_xml)
        self.assertIn("<w:gridCol", tbl_xml)
        ET.fromstring(f'<root xmlns:w="{docx_builder.W_NS}">{tbl_xml}</root>')

    def test_xlsx_numeric_strings_not_prefixed(self):
        self.assertEqual(xlsx_builder._sanitize_cell("-150.5"), "-150.5")
        self.assertEqual(xlsx_builder._sanitize_cell("+12"), "+12")
        self.assertEqual(xlsx_builder._sanitize_cell("=SUM(A1:A2)"), "'=SUM(A1:A2)")
        self.assertEqual(xlsx_builder._sanitize_cell("-cmd"), "'-cmd")
        self.assertEqual(document_engine._sanitize_xlsx_cell("-150.5"), "-150.5")
        self.assertEqual(document_engine._sanitize_xlsx_cell("=1+1"), "'=1+1")


if __name__ == "__main__":
    unittest.main()

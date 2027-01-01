#!/usr/bin/env python3
"""NEXUS Professional Presentation Design Engine.

Subcommands:
  build            Build a 16:9 professionally designed PPTX from a JSON spec,
                   optionally applying subtle PowerPoint COM transitions/animations.
  inspect          Validate OOXML integrity, text extraction, author PII, and
                   geometric layout QA checks (bounds, overlap, overflow, font size).
  render-previews  Export every slide to PNG using an isolated PowerPoint COM
                   instance (never closes or kills pre-existing user PowerPoint).
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Circle, FancyBboxPatch
from PIL import Image, ImageDraw, ImageOps

# 16:9 widescreen canvas constants (inches)
SLIDE_W = 13.333
SLIDE_H = 7.5
MARGIN_X = 0.65
CONTENT_W = SLIDE_W - 2 * MARGIN_X
HEADER_TOP = 0.42
BODY_TOP = 1.65
FOOTER_Y = 7.02
BODY_BOTTOM = 6.82
BODY_H = BODY_BOTTOM - BODY_TOP

# PowerPoint COM transition effect constants
PP_EFFECT_MAP = {
    "fade": 1793,   # ppEffectFadeSmoothly
    "push": 3844,   # ppEffectPushLeft
    "wipe": 2817,   # ppEffectWipeLeft
    "none": 0,      # ppEffectNone
}

# PowerPoint COM animation constants
MSO_ANIM_EFFECT_FADE = 10
MSO_ANIM_EFFECT_APPEAR = 1
MSO_ANIM_TRIGGER_WITH_PREV = 2
MSO_ANIM_TRIGGER_AFTER_PREV = 3

DEFAULT_PALETTE = {
    "bg": "#F8FAFC",
    "surface": "#FFFFFF",
    "surfaceAlt": "#EEF2F7",
    "primary": "#0F2544",
    "secondary": "#1E4E79",
    "accent": "#D97706",
    "textPrimary": "#0F172A",
    "textSecondary": "#475569",
    "textOnPrimary": "#FFFFFF",
    "border": "#CBD5E1",
    "headingFont": "Segoe UI",
    "bodyFont": "Segoe UI",
}


def hex_to_rgb_tuple(h: str) -> Tuple[int, int, int]:
    s = (h or "#000000").strip().lstrip("#")
    if len(s) != 6:
        return (0, 0, 0)
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def rgb(h: str) -> RGBColor:
    r, g, b = hex_to_rgb_tuple(h)
    return RGBColor(r, g, b)


def is_dark_hex(h: str) -> bool:
    r, g, b = hex_to_rgb_tuple(h)
    lum = 0.2126 * (r / 255.0) + 0.7152 * (g / 255.0) + 0.0722 * (b / 255.0)
    return lum < 0.45


def _measure_text_height(
    text: str,
    width_in: float,
    font_pt: float,
    line_spacing: float = 1.24,
    space_after_pt: float = 0.0,
) -> Tuple[int, float]:
    clean = str(text or "").strip()
    if not clean:
        return 0, 0.0
    eff_w = max(0.35, width_in - 0.06)
    chars_per_line = max(6.0, (eff_w * 72.0) / max(5.5, font_pt * 0.56))
    total_lines = 0
    paragraphs = clean.splitlines()
    for para in paragraphs:
        p = para.strip()
        if not p:
            total_lines += 1
            continue
        words = p.split()
        cur_len = 0
        p_lines = 1
        for w in words:
            w_len = len(w)
            if cur_len == 0:
                if w_len > chars_per_line:
                    extra = math.ceil(w_len / chars_per_line) - 1
                    p_lines += extra
                    cur_len = w_len % int(max(1, chars_per_line))
                else:
                    cur_len = w_len
            elif cur_len + 1 + w_len <= chars_per_line:
                cur_len += 1 + w_len
            else:
                p_lines += 1
                if w_len > chars_per_line:
                    extra = math.ceil(w_len / chars_per_line) - 1
                    p_lines += extra
                    cur_len = w_len % int(max(1, chars_per_line))
                else:
                    cur_len = w_len
        total_lines += max(1, p_lines)
    height_in = (total_lines * (font_pt * max(1.05, line_spacing)) + max(0, len(paragraphs) - 1) * space_after_pt) / 72.0
    return total_lines, height_in


def _fit_font_size(
    text: str,
    width_in: float,
    max_height_in: float,
    start_pt: float,
    min_pt: float,
    line_spacing: float = 1.20,
    space_after_pt: float = 0.0,
) -> Tuple[float, float]:
    fs = float(start_pt)
    floor_pt = float(min_pt)
    _, h = _measure_text_height(text, width_in, fs, line_spacing, space_after_pt)
    while h > max_height_in and fs > floor_pt:
        fs = max(floor_pt, fs - 0.5)
        _, h = _measure_text_height(text, width_in, fs, line_spacing, space_after_pt)
    return fs, h


def _measure_bullets_height(
    items: List[str],
    width_in: float,
    font_pt: float,
    line_spacing: float = 1.18,
    space_after_pt: float = 8.0,
) -> float:
    clean_items = [str(it).strip() for it in items[:6] if str(it).strip()]
    if not clean_items:
        return 0.0
    total_h = 0.0
    for i, it in enumerate(clean_items):
        _, ih = _measure_text_height(f"▪  {it}", width_in, font_pt, line_spacing, 0.0)
        total_h += ih + (space_after_pt / 72.0 if i < len(clean_items) - 1 else 0.0)
    return total_h


def _fit_bullets_font(
    items: List[str],
    width_in: float,
    max_height_in: float,
    start_pt: float,
    min_pt: float,
    line_spacing: float = 1.18,
    space_after_pt: float = 10.0,
) -> float:
    fs = float(start_pt)
    floor_pt = float(min_pt)
    while _measure_bullets_height(items, width_in, fs, line_spacing, space_after_pt) > max_height_in and fs > floor_pt:
        fs = max(floor_pt, fs - 0.5)
    return fs


def get_palette(spec: Dict[str, Any]) -> Dict[str, str]:
    p = dict(DEFAULT_PALETTE)
    if isinstance(spec.get("palette"), dict):
        for k, v in spec["palette"].items():
            if isinstance(v, str) and v.strip():
                p[k] = v.strip()
    return p


def set_slide_bg(slide, color_hex: str) -> None:
    bg = slide.background
    fill = bg.fill
    fill.solid()
    fill.fore_color.rgb = rgb(color_hex)


def _contrast_fg(bg_hex: str) -> str:
    r = hex_to_rgb_tuple(bg_hex)
    return "#0F172A" if _wcag_contrast_rgb((15, 23, 42), r) >= _wcag_contrast_rgb((255, 255, 255), r) else "#FFFFFF"


def _ensure_wcag_color(fg_hex: str, bg_hex: str, min_ratio: float = 4.5) -> str:
    try:
        if _wcag_contrast_rgb(hex_to_rgb_tuple(fg_hex), hex_to_rgb_tuple(bg_hex)) >= min_ratio:
            return fg_hex
    except Exception:
        pass
    return _contrast_fg(bg_hex)


def add_rect(
    slide,
    left: float,
    top: float,
    width: float,
    height: float,
    fill_hex: Optional[str] = None,
    border_hex: Optional[str] = None,
    border_pt: float = 0.75,
    rounded: bool = False,
    radius: float = 0.04,
):
    shape_type = MSO_SHAPE.ROUNDED_RECTANGLE if rounded else MSO_SHAPE.RECTANGLE
    shp = slide.shapes.add_shape(shape_type, Inches(left), Inches(top), Inches(width), Inches(height))
    if rounded:
        try:
            shp.adjustments[0] = radius
        except Exception:
            pass
    if fill_hex:
        shp.fill.solid()
        shp.fill.fore_color.rgb = rgb(fill_hex)
    else:
        shp.fill.background()
    if border_hex:
        shp.line.color.rgb = rgb(border_hex)
        shp.line.width = Pt(border_pt)
    else:
        shp.line.fill.background()
    shp.shadow.inherit = False
    return shp


def add_oval(slide, left: float, top: float, size: float, fill_hex: str, border_hex: Optional[str] = None, border_pt: float = 1.0):
    shp = slide.shapes.add_shape(MSO_SHAPE.OVAL, Inches(left), Inches(top), Inches(size), Inches(size))
    shp.fill.solid()
    shp.fill.fore_color.rgb = rgb(fill_hex)
    if border_hex:
        shp.line.color.rgb = rgb(border_hex)
        shp.line.width = Pt(border_pt)
    else:
        shp.line.fill.background()
    shp.shadow.inherit = False
    return shp


def add_textbox(
    slide,
    left: float,
    top: float,
    width: float,
    height: float,
    text: str,
    font_name: str,
    font_size: float,
    color_hex: str,
    bold: bool = False,
    italic: bool = False,
    align: PP_ALIGN = PP_ALIGN.LEFT,
    valign: MSO_ANCHOR = MSO_ANCHOR.TOP,
    line_spacing: float = 1.18,
    margin_lr: float = 0.02,
    margin_tb: float = 0.02,
):
    tb = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = valign
    tf.margin_left = Inches(margin_lr)
    tf.margin_right = Inches(margin_lr)
    tf.margin_top = Inches(margin_tb)
    tf.margin_bottom = Inches(margin_tb)
    p = tf.paragraphs[0]
    p.alignment = align
    p.line_spacing = line_spacing
    run = p.add_run()
    run.text = str(text or "")
    run.font.name = font_name
    run.font.size = Pt(font_size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = rgb(color_hex)
    return tb


def add_bullets(
    slide,
    left: float,
    top: float,
    width: float,
    height: float,
    items: List[str],
    font_name: str,
    font_size: float,
    color_hex: str,
    accent_hex: str,
    space_after_pt: float = 8.0,
    line_spacing: float = 1.18,
):
    tb = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.02)
    tf.margin_right = Inches(0.02)
    tf.margin_top = Inches(0.02)
    tf.margin_bottom = Inches(0.02)
    for idx, item in enumerate(items[:6]):
        p = tf.paragraphs[0] if idx == 0 else tf.add_paragraph()
        p.space_after = Pt(space_after_pt)
        p.line_spacing = line_spacing
        dot = p.add_run()
        dot.text = "▪  "
        dot.font.name = font_name
        dot.font.size = Pt(font_size)
        dot.font.bold = True
        dot.font.color.rgb = rgb(accent_hex)
        txt = p.add_run()
        txt.text = str(item).strip()
        txt.font.name = font_name
        txt.font.size = Pt(font_size)
        txt.font.color.rgb = rgb(color_hex)
    return tb


def add_header(slide, spec: Dict[str, Any], palette: Dict[str, str], on_dark: bool = False):
    kicker = (spec.get("kicker") or "").strip().upper()
    title = (spec.get("title") or "").strip()
    subtitle = (spec.get("subtitle") or "").strip()
    content = (spec.get("content") or "").strip()
    if content:
        subtitle = f"{subtitle}\n{content}" if subtitle else content
    accent = palette["accent"]
    primary_txt = palette["textOnPrimary"] if on_dark else palette["textPrimary"]
    secondary_txt = "#CBD5E1" if on_dark else palette["textSecondary"]

    # Subtle top accent bar
    add_rect(slide, 0, 0, SLIDE_W, 0.08, fill_hex=accent)

    y = HEADER_TOP
    if kicker:
        add_textbox(
            slide, MARGIN_X, y, CONTENT_W, 0.26,
            kicker, palette["bodyFont"], 11, accent, bold=True, line_spacing=1.0,
        )
        y += 0.28

    title_size = 28 if len(title) <= 58 else 24
    title_size, est_title_h = _fit_font_size(title, CONTENT_W, 0.86, title_size, 22.0, line_spacing=1.08)
    title_h = max(0.50, min(0.90, est_title_h + 0.06))
    add_textbox(
        slide, MARGIN_X, y, CONTENT_W, title_h,
        title, palette["headingFont"], title_size, primary_txt, bold=True, line_spacing=1.08,
    )
    y += title_h + 0.04

    if subtitle:
        sub_fs, est_sub_h = _fit_font_size(subtitle, CONTENT_W, 0.56, 13.0, 10.5, line_spacing=1.12)
        sub_h = max(0.32, min(0.60, est_sub_h + 0.06))
        add_textbox(
            slide, MARGIN_X, y, CONTENT_W, sub_h,
            subtitle, palette["bodyFont"], sub_fs, secondary_txt, line_spacing=1.12,
        )
        y += sub_h + 0.04

    # Clean divider rule
    rule_y = max(1.42, min(y + 0.05, 2.08))
    add_rect(slide, MARGIN_X, rule_y, 1.15, 0.045, fill_hex=accent)
    add_rect(slide, MARGIN_X + 1.15, rule_y + 0.015, CONTENT_W - 1.15, 0.015, fill_hex=palette["border"])
    return rule_y + 0.16


def add_footer(slide, index: int, total: int, label: str, palette: Dict[str, str], on_dark: bool = False):
    line_col = "#334155" if on_dark else palette["border"]
    txt_col = "#94A3B8" if on_dark else palette["textSecondary"]
    add_rect(slide, MARGIN_X, FOOTER_Y - 0.06, CONTENT_W, 0.01, fill_hex=line_col)
    if label:
        add_textbox(
            slide, MARGIN_X, FOOTER_Y, CONTENT_W - 1.2, 0.26,
            label, palette["bodyFont"], 10, txt_col, line_spacing=1.0,
        )
    add_textbox(
        slide, SLIDE_W - MARGIN_X - 1.0, FOOTER_Y, 1.0, 0.26,
        f"{index} / {total}", palette["bodyFont"], 10, txt_col,
        bold=True, align=PP_ALIGN.RIGHT, line_spacing=1.0,
    )


def render_icon_badge(icon_name: str, bg_hex: str, fg_hex: str, size_px: int = 128) -> io.BytesIO:
    img = Image.new("RGBA", (size_px, size_px), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    br, bg, bb = hex_to_rgb_tuple(bg_hex)
    fr, fg, fb = hex_to_rgb_tuple(fg_hex)
    d.ellipse((4, 4, size_px - 4, size_px - 4), fill=(br, bg, bb, 255))
    c = size_px / 2.0
    w = max(4, size_px // 16)
    col = (fr, fg, fb, 255)
    name = (icon_name or "layers").lower()

    if name == "target":
        d.ellipse((c - 32, c - 32, c + 32, c + 32), outline=col, width=w)
        d.ellipse((c - 18, c - 18, c + 18, c + 18), outline=col, width=w)
        d.ellipse((c - 6, c - 6, c + 6, c + 6), fill=col)
    elif name == "chart" or name == "trend":
        d.rectangle((c - 28, c + 6, c - 16, c + 28), fill=col)
        d.rectangle((c - 6, c - 10, c + 6, c + 28), fill=col)
        d.rectangle((c + 16, c - 26, c + 28, c + 28), fill=col)
    elif name == "check":
        d.line([(c - 26, c + 2), (c - 6, c + 22), (c + 28, c - 20)], fill=col, width=w + 2, joint="curve")
    elif name == "bolt":
        pts = [(c + 6, c - 32), (c - 20, c + 4), (c - 2, c + 4), (c - 8, c + 32), (c + 20, c - 6), (c + 2, c - 6)]
        d.polygon(pts, fill=col)
    elif name == "shield":
        pts = [(c, c - 30), (c + 26, c - 18), (c + 22, c + 10), (c, c + 32), (c - 22, c + 10), (c - 26, c - 18)]
        d.polygon(pts, outline=col, width=w)
    elif name == "clock":
        d.ellipse((c - 28, c - 28, c + 28, c + 28), outline=col, width=w)
        d.line([(c, c), (c, c - 18)], fill=col, width=w)
        d.line([(c, c), (c + 14, c + 6)], fill=col, width=w)
    elif name == "users":
        d.ellipse((c - 12, c - 26, c + 12, c - 2), fill=col)
        d.arc((c - 26, c + 2, c + 26, c + 42), 180, 360, fill=col, width=w + 2)
    elif name == "star":
        pts = []
        for i in range(10):
            ang = -math.pi / 2 + i * math.pi / 5
            rad = 30 if i % 2 == 0 else 13
            pts.append((c + rad * math.cos(ang), c + rad * math.sin(ang)))
        d.polygon(pts, fill=col)
    else:  # layers / default
        d.polygon([(c, c - 26), (c + 30, c - 10), (c, c + 6), (c - 30, c - 10)], outline=col, width=w)
        d.line([(c - 30, c + 6), (c, c + 22), (c + 30, c + 6)], fill=col, width=w)

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return buf


def generate_themed_visual_art(palette: Dict[str, str], width_px: int = 960, height_px: int = 720) -> io.BytesIO:
    """Bespoke geometric vector-style visual artwork when image_text has no external image."""
    fig, ax = plt.subplots(figsize=(width_px / 150.0, height_px / 150.0), dpi=150)
    fig.patch.set_facecolor(palette["primary"])
    ax.set_facecolor(palette["primary"])
    ax.set_xlim(0, 10)
    ax.set_ylim(0, 7.5)
    ax.axis("off")

    # Subtle grid rings and bars
    ax.add_patch(Circle((7.6, 5.2), 2.8, facecolor=palette["secondary"], alpha=0.45, edgecolor="none"))
    ax.add_patch(Circle((2.1, 1.8), 2.1, facecolor=palette["accent"], alpha=0.22, edgecolor="none"))
    ax.add_patch(Circle((7.6, 5.2), 1.65, facecolor="none", edgecolor=palette["accent"], linewidth=2.2, alpha=0.75))

    # Ascending bar motif
    bar_vals = [1.8, 2.7, 3.6, 4.9, 5.8]
    for i, val in enumerate(bar_vals):
        x = 1.6 + i * 1.35
        color = palette["accent"] if i == len(bar_vals) - 1 else "#FFFFFF"
        alpha = 0.92 if i == len(bar_vals) - 1 else 0.24 + i * 0.1
        ax.add_patch(FancyBboxPatch((x, 1.0), 0.78, val * 0.78, boxstyle="round,pad=0.06,rounding_size=0.14",
                                    facecolor=color, edgecolor="none", alpha=alpha))

    # Trend line overlay
    xs = [1.99 + i * 1.35 for i in range(len(bar_vals))]
    ys = [1.2 + v * 0.78 for v in bar_vals]
    ax.plot(xs, ys, color=palette["accent"], linewidth=2.8, alpha=0.95)
    ax.scatter(xs, ys, color="#FFFFFF", s=55, zorder=5, edgecolors=palette["accent"], linewidth=2)

    buf = io.BytesIO()
    plt.subplots_adjust(left=0, right=1, top=1, bottom=0)
    fig.savefig(buf, format="png", dpi=150, facecolor=palette["primary"])
    plt.close(fig)
    buf.seek(0)
    return buf


def prepare_image_cover(image_path: str, target_w_in: float, target_h_in: float) -> io.BytesIO:
    if not image_path or image_path.startswith(("\\\\", "//")):
        raise ValueError(f"Blocked unsafe image path: {image_path}")
    resolved = os.path.realpath(image_path)
    approved_env = os.environ.get("NEXUS_APPROVED_DIRS", "").strip()
    if approved_env:
        try:
            approved_list = json.loads(approved_env)
            if isinstance(approved_list, list) and approved_list:
                norm_res = os.path.normcase(resolved)
                allowed = False
                for d in approved_list:
                    norm_d = os.path.normcase(os.path.realpath(str(d))).rstrip("\\/")
                    if norm_res == norm_d or norm_res.startswith(norm_d + os.sep):
                        allowed = True
                        break
                if not allowed:
                    raise ValueError(f"Blocked image path outside approved directories: {image_path}")
        except json.JSONDecodeError:
            pass
    target_w = max(320, int(target_w_in * 160))
    target_h = max(240, int(target_h_in * 160))
    with Image.open(resolved) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        fitted = ImageOps.fit(im, (target_w, target_h), method=Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        fitted.save(buf, format="PNG")
        buf.seek(0)
        return buf


def render_chart_png(chart: Dict[str, Any], palette: Dict[str, str], width_in: float, height_in: float) -> io.BytesIO:
    ctype = (chart.get("type") or "bar").lower()
    labels = [str(x) for x in (chart.get("labels") or [])]
    values = [float(x) for x in (chart.get("values") or [])]
    series = chart.get("series") or []
    unit = str(chart.get("unit") or "")
    y_label = str(chart.get("yLabel") or "")
    chart_title = str(chart.get("title") or "")

    bg_col = palette["surface"]
    text_col = palette["textPrimary"]
    muted_col = palette["textSecondary"]
    grid_col = palette["border"]
    color_cycle = [palette["primary"], palette["accent"], palette["secondary"], "#0D9488", "#6366F1"]

    fig, ax = plt.subplots(figsize=(width_in, height_in), dpi=180)
    fig.patch.set_facecolor(bg_col)
    ax.set_facecolor(bg_col)

    plt.rcParams["font.family"] = "sans-serif"
    plt.rcParams["font.sans-serif"] = ["Segoe UI", "DejaVu Sans", "Arial"]

    if ctype == "donut":
        if not values and series:
            values = [float(v) for v in series[0].get("values", [])]
        if any(v < 0 for v in values) or sum(values) <= 0:
            raise ValueError("Donut chart values must be non-negative and sum to a positive number.")
        colors = [color_cycle[i % len(color_cycle)] for i in range(len(values))]
        wedges, texts, autotexts = ax.pie(
            values,
            labels=labels,
            autopct="%1.0f%%",
            startangle=90,
            colors=colors,
            pctdistance=0.76,
            wedgeprops={"width": 0.42, "edgecolor": bg_col, "linewidth": 2.5},
            textprops={"color": text_col, "fontsize": 10.5, "fontweight": "bold"},
        )
        for at in autotexts:
            at.set_color("#FFFFFF")
            at.set_fontsize(9.5)
            at.set_fontweight("bold")
        ax.axis("equal")
    elif ctype == "barh":
        if not values and series:
            values = [float(v) for v in series[0].get("values", [])]
        y_pos = list(range(len(labels)))
        colors = [palette["accent"] if i == len(values) - 1 else palette["primary"] for i in range(len(values))]
        bars = ax.barh(y_pos, values, color=colors, height=0.58, edgecolor="none")
        ax.set_yticks(y_pos)
        ax.set_yticklabels(labels, color=text_col, fontsize=10, fontweight="bold")
        ax.invert_yaxis()
        max_v = max(values) if values else 1.0
        ax.set_xlim(0, max_v * 1.22)
        for b, val in zip(bars, values):
            ax.text(val + max_v * 0.025, b.get_y() + b.get_height() / 2, f"{val:g}{unit}",
                    va="center", ha="left", color=text_col, fontsize=9.5, fontweight="bold")
        ax.xaxis.grid(True, linestyle="--", alpha=0.45, color=grid_col)
        ax.set_axisbelow(True)
    elif ctype == "line":
        x_pos = list(range(len(labels)))
        if series:
            for si, s in enumerate(series[:4]):
                svals = [float(v) for v in s.get("values", [])]
                col = color_cycle[si % len(color_cycle)]
                ax.plot(x_pos[:len(svals)], svals, marker="o", linewidth=2.8, markersize=7,
                        color=col, label=str(s.get("name", f"Series {si + 1}")))
                if len(svals) > 0:
                    ax.annotate(f"{svals[-1]:g}{unit}", (x_pos[len(svals) - 1], svals[-1]),
                                textcoords="offset points", xytext=(0, 9), ha="center",
                                fontsize=9, fontweight="bold", color=col)
            ax.legend(frameon=False, loc="upper left", fontsize=9.5, labelcolor=text_col)
        else:
            ax.plot(x_pos, values, marker="o", linewidth=3.0, markersize=8, color=palette["primary"], markerfacecolor=palette["accent"])
            ax.fill_between(x_pos, values, color=palette["primary"], alpha=0.1)
            for x, val in zip(x_pos, values):
                ax.annotate(f"{val:g}{unit}", (x, val), textcoords="offset points", xytext=(0, 9),
                            ha="center", fontsize=9.5, fontweight="bold", color=text_col)
        ax.set_xticks(x_pos)
        ax.set_xticklabels(labels, color=text_col, fontsize=10, fontweight="bold")
        ax.yaxis.grid(True, linestyle="--", alpha=0.45, color=grid_col)
        ax.set_axisbelow(True)
    elif ctype == "grouped_bar" and series:
        n = max(1, len(series[:3]))
        x_pos = list(range(len(labels)))
        bar_w = 0.72 / n
        max_v = 1.0
        for si, s in enumerate(series[:3]):
            svals = [float(v) for v in s.get("values", [])]
            if svals:
                max_v = max(max_v, max(svals))
            offsets = [x + (si - (n - 1) / 2.0) * bar_w for x in x_pos[:len(svals)]]
            col = color_cycle[si % len(color_cycle)]
            bars = ax.bar(offsets, svals, width=bar_w * 0.9, color=col, label=str(s.get("name", f"S{si + 1}")))
            for b, val in zip(bars, svals):
                ax.text(b.get_x() + b.get_width() / 2, val + max_v * 0.02, f"{val:g}{unit}",
                        ha="center", va="bottom", fontsize=8.0, fontweight="bold", color=text_col)
        ax.set_xticks(x_pos)
        ax.set_xticklabels(labels, color=text_col, fontsize=10, fontweight="bold")
        ax.set_ylim(0, max_v * 1.24)
        ax.legend(frameon=False, loc="upper left", fontsize=9.5, labelcolor=text_col, ncol=n)
        ax.yaxis.grid(True, linestyle="--", alpha=0.45, color=grid_col)
        ax.set_axisbelow(True)
    else:  # default vertical bar
        if not values and series:
            values = [float(v) for v in series[0].get("values", [])]
        x_pos = list(range(len(labels)))
        colors = [palette["accent"] if i == len(values) - 1 else palette["primary"] for i in range(len(values))]
        bars = ax.bar(x_pos, values, color=colors, width=0.56, edgecolor="none")
        ax.set_xticks(x_pos)
        ax.set_xticklabels(labels, color=text_col, fontsize=10, fontweight="bold")
        max_v = max(values) if values else 1.0
        ax.set_ylim(0, max_v * 1.22)
        for b, val in zip(bars, values):
            ax.text(b.get_x() + b.get_width() / 2, val + max_v * 0.025, f"{val:g}{unit}",
                    ha="center", va="bottom", fontsize=9.5, fontweight="bold", color=text_col)
        ax.yaxis.grid(True, linestyle="--", alpha=0.45, color=grid_col)
        ax.set_axisbelow(True)

    if ctype != "donut":
        ax.spines["top"].set_visible(False)
        ax.spines["right"].set_visible(False)
        ax.spines["left"].set_color(grid_col)
        ax.spines["bottom"].set_color(grid_col)
        ax.tick_params(axis="y", colors=muted_col, labelsize=9)
        ax.tick_params(axis="x", colors=text_col, length=0, pad=7)
        if y_label:
            ax.set_ylabel(y_label, color=muted_col, fontsize=9.5, fontweight="bold")

    if chart_title:
        ax.set_title(chart_title, color=text_col, fontsize=12, fontweight="bold", pad=14, loc="left")

    plt.tight_layout(pad=1.0)
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=180, facecolor=bg_col)
    plt.close(fig)
    buf.seek(0)
    return buf


def render_infographic_hub_png(center_label: str, nodes: List[Dict[str, Any]], palette: Dict[str, str], width_in: float, height_in: float) -> io.BytesIO:
    fig, ax = plt.subplots(figsize=(width_in, height_in), dpi=170)
    fig.patch.set_facecolor(palette["bg"])
    ax.set_facecolor(palette["bg"])
    ax.set_xlim(-5.2, 5.2)
    ax.set_ylim(-3.4, 3.4)
    ax.set_aspect("equal")
    ax.axis("off")

    n = max(1, min(6, len(nodes)))
    radius = 2.45
    node_colors = [palette["primary"], palette["secondary"], palette["accent"], palette["primary"], palette["secondary"], palette["accent"]]

    # Dashed orbit ring
    orbit = Circle((0, 0), radius, facecolor="none", edgecolor=palette["border"], linewidth=1.6, linestyle="--")
    ax.add_patch(orbit)

    for i in range(n):
        ang = math.pi / 2 - i * (2 * math.pi / n)
        nx = radius * math.cos(ang)
        ny = radius * math.sin(ang)
        ax.plot([0, nx], [0, ny], color=palette["border"], linewidth=2.2, zorder=1)
        ax.add_patch(Circle((nx, ny), 0.62, facecolor=node_colors[i % len(node_colors)], edgecolor="#FFFFFF", linewidth=2.5, zorder=3))
        ax.text(nx, ny, str(i + 1), ha="center", va="center", color="#FFFFFF", fontsize=13, fontweight="bold", zorder=4)
        # Compact label outside the node
        lx = (radius + 1.05) * math.cos(ang)
        ly = (radius + 1.02) * math.sin(ang)
        ha = "center" if abs(math.cos(ang)) < 0.35 else ("left" if math.cos(ang) > 0 else "right")
        title = _strip_leading_num(str(nodes[i].get("title", "")).strip())
        if len(title) > 20:
            title = title[:19] + "…"
        ax.text(lx, ly, title, ha=ha, va="center", color=palette["textPrimary"], fontsize=9.2, fontweight="bold", zorder=4)

    ax.add_patch(Circle((0, 0), 1.05, facecolor=palette["primary"], edgecolor=palette["accent"], linewidth=3.5, zorder=5))
    center_raw = " ".join(str(center_label or "CORE").split())
    import textwrap as _tw
    if len(center_raw) <= 10:
        center_wrapped, center_fs = center_raw, 11.0
    elif len(center_raw) <= 22:
        center_wrapped, center_fs = "\n".join(_tw.wrap(center_raw, width=12)[:3]), 9.2
    else:
        center_wrapped, center_fs = "\n".join(_tw.wrap(center_raw, width=13)[:4]), 8.0
    ax.text(0, 0, center_wrapped, ha="center", va="center", color="#FFFFFF", fontsize=center_fs, fontweight="bold", linespacing=1.18, zorder=6)

    plt.subplots_adjust(left=0.02, right=0.98, top=0.98, bottom=0.02)
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=170, facecolor=palette["bg"])
    plt.close(fig)
    buf.seek(0)
    return buf


# ---------------------------------------------------------------------------
# 12 Professional Slide Layouts
# ---------------------------------------------------------------------------

def build_hero_slide(slide, spec, palette, idx, total):
    dark = not is_dark_hex(palette["primary"])
    # Hero always uses strong primary canvas for visual impact
    hero_bg = palette["primary"] if not is_dark_hex(palette["bg"]) else palette["surface"]
    text_main = palette["textOnPrimary"] if not is_dark_hex(palette["bg"]) else palette["textPrimary"]
    text_sub = "#CBD5E1" if not is_dark_hex(palette["bg"]) else palette["textSecondary"]
    set_slide_bg(slide, hero_bg)

    # Geometric accent shapes on right side
    add_rect(slide, 0, 0, 0.24, SLIDE_H, fill_hex=palette["accent"])
    add_rect(slide, SLIDE_W - 3.65, 0, 3.65, SLIDE_H, fill_hex=palette["secondary"] if not is_dark_hex(palette["bg"]) else palette["surfaceAlt"])
    add_oval(slide, SLIDE_W - 2.95, 1.35, 2.3, palette["accent"])
    add_oval(slide, SLIDE_W - 4.05, 4.35, 1.45, palette["accent"])

    # Kicker pill
    kicker = (spec.get("kicker") or "STRATEGIC PRESENTATION").strip().upper()
    pill_w = min(5.2, max(2.2, len(kicker) * 0.13 + 0.7))
    add_rect(slide, 0.95, 1.55, pill_w, 0.42, fill_hex=palette["accent"], rounded=True, radius=0.45)
    add_textbox(
        slide, 1.05, 1.55, pill_w - 0.2, 0.42,
        kicker, palette["bodyFont"], 11, _contrast_fg(palette["accent"]), bold=True,
        align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
    )

    title = (spec.get("title") or "").strip()
    title_start = 42.0 if len(title) <= 38 else (36.0 if len(title) <= 62 else 30.0)
    title_size, est_title_h = _fit_font_size(title, 7.9, 2.00, title_start, 22.0, line_spacing=1.18)
    title_y = 2.08
    has_descender = any(ch in title for ch in "ygpjqęą")
    descender_pad = max(0.24, (title_size * (0.42 if has_descender else 0.30)) / 72.0)
    title_h = max(0.98, min(2.42, est_title_h + descender_pad))
    add_textbox(
        slide, 0.95, title_y, 7.9, title_h,
        title, palette["headingFont"], title_size, text_main, bold=True, line_spacing=1.18,
    )

    rule_y = min(4.78, title_y + title_h + (0.28 if has_descender else 0.24))
    add_rect(slide, 0.95, rule_y, 1.6, 0.07, fill_hex=palette["accent"])

    subtitle = (spec.get("subtitle") or "").strip()
    content = (spec.get("content") or "").strip()
    badges = spec.get("badges") or spec.get("highlights") or []
    badge_top = 6.32
    max_body_bottom = badge_top - 0.18 if badges else 6.72
    body_y = rule_y + 0.20
    avail_h = max(0.90, max_body_bottom - body_y)
    if subtitle and content:
        sub_budget = avail_h * 0.48
        sub_start = 15.0 if len(subtitle) <= 115 else (13.5 if len(subtitle) <= 165 else 12.0)
        sub_fs, est_sub_h = _fit_font_size(subtitle, 7.8, sub_budget, sub_start, 10.5, line_spacing=1.18)
        sub_h = max(0.38, min(sub_budget, est_sub_h + 0.08))
        add_textbox(
            slide, 0.95, body_y, 7.8, sub_h,
            subtitle, palette["bodyFont"], sub_fs, text_sub, line_spacing=1.18,
        )
        body_y += sub_h + 0.10
        rem_h = max(0.42, max_body_bottom - body_y)
        cont_start = 12.5 if len(content) <= 160 else (11.5 if len(content) <= 230 else 10.5)
        cont_fs, _ = _fit_font_size(content, 7.8, rem_h, cont_start, 10.0, line_spacing=1.16)
        add_textbox(
            slide, 0.95, body_y, 7.8, rem_h,
            content, palette["bodyFont"], cont_fs, text_sub, line_spacing=1.16,
        )
    elif subtitle:
        sub_start = 17.0 if len(subtitle) <= 110 else (15.0 if len(subtitle) <= 170 else 13.5)
        sub_fs, _ = _fit_font_size(subtitle, 7.8, avail_h, sub_start, 10.5, line_spacing=1.20)
        add_textbox(
            slide, 0.95, body_y, 7.8, avail_h,
            subtitle, palette["bodyFont"], sub_fs, text_sub, line_spacing=1.20,
        )
    elif content:
        cont_start = 14.0 if len(content) <= 180 else 12.2
        cont_fs, _ = _fit_font_size(content, 7.8, avail_h, cont_start, 10.0, line_spacing=1.20)
        add_textbox(
            slide, 0.95, body_y, 7.8, avail_h,
            content, palette["bodyFont"], cont_fs, text_sub, line_spacing=1.20,
        )

    if badges:
        bx = 0.95
        for b in badges[:4]:
            btxt = str(b).strip()
            bw = min(2.6, max(1.3, len(btxt) * 0.105 + 0.45))
            if bx + bw > 8.9:
                break
            add_rect(slide, bx, badge_top, bw, 0.42, fill_hex=None, border_hex=palette["accent"], border_pt=1.2, rounded=True, radius=0.4)
            add_textbox(
                slide, bx + 0.08, badge_top, bw - 0.16, 0.42,
                btxt, palette["bodyFont"], 10.5, text_main, bold=True,
                align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
            )
            bx += bw + 0.18


def build_split_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    h = BODY_BOTTOM - top_y
    gap = 0.42
    left_w = (CONTENT_W - gap) * 0.52
    right_w = CONTENT_W - gap - left_w
    right_x = MARGIN_X + left_w + gap

    # Left panel card (strict WCAG >= 4.5:1 on title, body, and bullet dots)
    left_bg = palette["surface"]
    left_title_fg = _ensure_wcag_color(palette["primary"], left_bg, 4.5)
    left_fg = _ensure_wcag_color(palette["textPrimary"], left_bg, 4.5)
    left_bullet_fg = _ensure_wcag_color(palette["accent"], left_bg, 4.5)
    add_rect(slide, MARGIN_X, top_y, left_w, h, fill_hex=left_bg, border_hex=palette["border"], rounded=True, radius=0.03)
    add_rect(slide, MARGIN_X, top_y, left_w, 0.09, fill_hex=palette["primary"])
    lt_text = str(spec.get("leftTitle") or "Key Context")
    lt_fs, lt_est = _fit_font_size(lt_text, left_w - 0.7, 0.72, 18.0, 14.0, line_spacing=1.10)
    lt_h = max(0.42, min(0.76, lt_est + 0.08))
    add_textbox(
        slide, MARGIN_X + 0.35, top_y + 0.26, left_w - 0.7, lt_h,
        lt_text, palette["headingFont"], lt_fs, left_title_fg, bold=True, line_spacing=1.10,
    )
    l_bullets = spec.get("leftBullets") or spec.get("bullets") or []
    l_by = top_y + 0.26 + lt_h + 0.14
    l_bh = max(0.80, top_y + h - l_by - 0.20)
    l_bfs = _fit_bullets_font(l_bullets, left_w - 0.7, l_bh, 14.0, 10.5, line_spacing=1.18, space_after_pt=10.0)
    add_bullets(
        slide, MARGIN_X + 0.35, l_by, left_w - 0.7, l_bh,
        l_bullets, palette["bodyFont"], l_bfs, left_fg, left_bullet_fg, space_after_pt=10,
    )

    # Right highlighted panel (strict WCAG >= 4.5:1 — never cyan bullets on cyan bg!)
    right_bg = palette["surfaceAlt"] if is_dark_hex(palette["bg"]) else palette["primary"]
    right_fg = _contrast_fg(right_bg)
    right_bullet_fg = _ensure_wcag_color(palette["accent"], right_bg, 4.5)
    add_rect(slide, right_x, top_y, right_w, h, fill_hex=right_bg, border_hex=palette["border"] if is_dark_hex(palette["bg"]) else None, rounded=True, radius=0.03)
    add_rect(slide, right_x, top_y, right_w, 0.09, fill_hex=palette["accent"])
    rt_text = str(spec.get("rightTitle") or "Strategic Impact")
    rt_fs, rt_est = _fit_font_size(rt_text, right_w - 0.7, 0.72, 18.0, 14.0, line_spacing=1.10)
    rt_h = max(0.42, min(0.76, rt_est + 0.08))
    add_textbox(
        slide, right_x + 0.35, top_y + 0.26, right_w - 0.7, rt_h,
        rt_text, palette["headingFont"], rt_fs, right_fg, bold=True, line_spacing=1.10,
    )
    r_bullets = spec.get("rightBullets") or []
    r_by = top_y + 0.26 + rt_h + 0.14
    r_bh = max(0.80, top_y + h - r_by - 0.20)
    r_bfs = _fit_bullets_font(r_bullets, right_w - 0.7, r_bh, 14.0, 10.5, line_spacing=1.18, space_after_pt=10.0)
    add_bullets(
        slide, right_x + 0.35, r_by, right_w - 0.7, r_bh,
        r_bullets, palette["bodyFont"], r_bfs, right_fg, right_bullet_fg, space_after_pt=10,
    )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_image_text_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    h = BODY_BOTTOM - top_y
    img_w = 5.45
    img_h = h - (0.38 if spec.get("imageCaption") else 0.0)
    gap = 0.48
    txt_x = MARGIN_X + img_w + gap
    txt_w = CONTENT_W - img_w - gap

    # Image frame
    img_path = spec.get("imagePath") or ""
    if img_path and os.path.isfile(img_path):
        img_stream = prepare_image_cover(img_path, img_w, img_h)
    else:
        img_stream = generate_themed_visual_art(palette, int(img_w * 160), int(img_h * 160))
    add_rect(slide, MARGIN_X - 0.03, top_y - 0.03, img_w + 0.06, img_h + 0.06, fill_hex=palette["border"])
    slide.shapes.add_picture(img_stream, Inches(MARGIN_X), Inches(top_y), width=Inches(img_w), height=Inches(img_h))

    if spec.get("imageCaption"):
        add_textbox(
            slide, MARGIN_X, top_y + img_h + 0.08, img_w, 0.28,
            spec["imageCaption"], palette["bodyFont"], 10.5, palette["textSecondary"], italic=True,
        )

    # Right text block
    add_textbox(
        slide, txt_x, top_y + 0.1, txt_w, 0.44,
        spec.get("rightTitle") or "Core Takeaways", palette["headingFont"], 19, palette["primary"], bold=True,
    )
    add_rect(slide, txt_x, top_y + 0.56, 0.9, 0.05, fill_hex=palette["accent"])
    add_bullets(
        slide, txt_x, top_y + 0.82, txt_w, h - 1.0,
        spec.get("bullets") or spec.get("rightBullets") or [],
        palette["bodyFont"], 14.5, palette["textPrimary"], palette["accent"], space_after_pt=12,
    )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_comparison_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    h = BODY_BOTTOM - top_y
    cols = (spec.get("columns") or [])[:3]
    if not cols:
        cols = [{"heading": "Option A", "points": []}, {"heading": "Option B", "points": []}]
    n = len(cols)
    gap = 0.34
    col_w = (CONTENT_W - gap * (n - 1)) / n
    col_header_metrics = []
    for col in cols:
        htxt = str(col.get("heading") or "Column")
        stxt = str(col.get("subtitle") or "").strip()
        hfs, hest = _fit_font_size(htxt, col_w - 0.56, 0.78, 17.0, 13.0, line_spacing=1.10)
        hh = max(0.38, min(0.84, hest + 0.08))
        sfs, sest = _fit_font_size(stxt, col_w - 0.56, 0.48, 11.0, 9.8, line_spacing=1.12) if stxt else (11.0, 0.0)
        sh_box = max(0.26, min(0.52, sest + 0.06)) if stxt else 0.0
        total_head = max(0.86, 0.14 + hh + (0.06 + sh_box if stxt else 0.0) + 0.14)
        col_header_metrics.append((hfs, hh, sfs, sh_box, total_head))
    shared_head_h = max(m[4] for m in col_header_metrics)

    max_copy_height = max(
        shared_head_h + 0.36 + _measure_bullets_height(col.get("points") or [], col_w - 0.56, 13.5, 1.18, 10.0)
        for col in cols
    )
    card_h = min(h, max(3.50, max_copy_height))
    card_y = top_y + (h - card_h) / 2

    for ci, col in enumerate(cols):
        cx = MARGIN_X + ci * (col_w + gap)
        highlighted = bool(col.get("highlight")) or (n == 2 and ci == 1)
        head_bg = palette["accent"] if highlighted else palette["primary"]
        border_col = palette["accent"] if highlighted else palette["border"]
        border_pt = 1.75 if highlighted else 0.85
        head_fg = _contrast_fg(head_bg)
        head_sub_fg = _ensure_wcag_color("#1E293B" if head_fg == "#0F172A" else "#E2E8F0", head_bg, 4.5)
        body_fg = _ensure_wcag_color(palette["textPrimary"], palette["surface"], 4.5)
        bullet_dot_fg = _ensure_wcag_color(head_bg, palette["surface"], 4.5)
        hfs, hh, sfs, sh_box, _ = col_header_metrics[ci]

        add_rect(slide, cx, card_y, col_w, card_h, fill_hex=palette["surface"], border_hex=border_col, border_pt=border_pt, rounded=True, radius=0.03)
        add_rect(slide, cx, card_y, col_w, shared_head_h, fill_hex=head_bg)
        add_textbox(
            slide, cx + 0.28, card_y + 0.14, col_w - 0.56, hh,
            col.get("heading") or f"Column {ci + 1}", palette["headingFont"], hfs, head_fg, bold=True, line_spacing=1.10,
        )
        if col.get("subtitle"):
            sub_y = card_y + 0.14 + hh + 0.06
            add_textbox(
                slide, cx + 0.28, sub_y, col_w - 0.56, sh_box,
                col["subtitle"], palette["bodyFont"], sfs, head_sub_fg, line_spacing=1.12,
            )
        pts = col.get("points") or []
        bul_y = card_y + shared_head_h + 0.16
        bul_h = max(0.80, card_h - shared_head_h - 0.30)
        bul_fs = _fit_bullets_font(pts, col_w - 0.56, bul_h, 13.5, 10.0, line_spacing=1.18, space_after_pt=10.0)
        add_bullets(
            slide, cx + 0.28, bul_y, col_w - 0.56, bul_h,
            pts, palette["bodyFont"], bul_fs, body_fg, bullet_dot_fg, space_after_pt=10,
        )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_timeline_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    steps = (spec.get("steps") or [])[:5]
    if not steps:
        steps = [{"phase": "Phase 1", "title": "Milestone", "detail": ""}]
    n = len(steps)
    gap = 0.24
    col_w = (CONTENT_W - gap * (n - 1)) / n
    track_y = top_y + 1.38

    # Connecting horizontal track
    add_rect(slide, MARGIN_X + col_w * 0.5, track_y + 0.26, CONTENT_W - col_w, 0.06, fill_hex=palette["secondary"])

    for si, st in enumerate(steps):
        sx = MARGIN_X + si * (col_w + gap)
        cx = sx + col_w / 2.0
        node_col = palette["accent"] if si == n - 1 else palette["primary"]

        # Phase label above track
        add_textbox(
            slide, sx + 0.05, track_y - 0.58, col_w - 0.1, 0.42,
            str(st.get("phase") or f"STEP {si + 1}").upper(),
            palette["bodyFont"], 12.5, node_col, bold=True, align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.BOTTOM,
        )

        # Milestone circle
        node_size = 0.58
        add_oval(slide, cx - node_size / 2, track_y, node_size, node_col, border_hex=palette["surface"], border_pt=2.5)
        add_textbox(
            slide, cx - node_size / 2, track_y, node_size, node_size,
            str(si + 1), palette["headingFont"], 14, _contrast_fg(node_col), bold=True,
            align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
        )

        # Detail card below
        card_y = track_y + 0.92
        card_h = BODY_BOTTOM - card_y
        add_rect(slide, sx, card_y, col_w, card_h, fill_hex=palette["surface"], border_hex=palette["border"], rounded=True, radius=0.04)
        add_rect(slide, sx, card_y, col_w, 0.06, fill_hex=node_col)
        st_title = _strip_leading_num(st.get("title") or "")
        st_tfs, st_test = _fit_font_size(st_title, col_w - 0.36, 0.86, 14.0, 11.5, line_spacing=1.12)
        st_th = max(0.50, min(0.92, st_test + 0.08))
        add_textbox(
            slide, sx + 0.18, card_y + 0.20, col_w - 0.36, st_th,
            st_title, palette["headingFont"], st_tfs, palette["textPrimary"], bold=True, line_spacing=1.12,
        )
        st_detail = str(st.get("detail") or "")
        d_top = card_y + 0.20 + st_th + 0.08
        d_h = max(0.50, card_y + card_h - d_top - 0.14)
        d_fs, _ = _fit_font_size(st_detail, col_w - 0.36, d_h, 12.0, 10.0, line_spacing=1.20)
        add_textbox(
            slide, sx + 0.18, d_top, col_w - 0.36, d_h,
            st_detail, palette["bodyFont"], d_fs, palette["textSecondary"], line_spacing=1.20,
        )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_process_diagram_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    steps = (spec.get("steps") or [])[:5]
    if not steps:
        steps = [{"title": "Step 1", "detail": ""}]
    n = len(steps)
    arrow_space = 0.36
    card_w = (CONTENT_W - arrow_space * (n - 1)) / n
    has_takeaway = bool(spec.get("takeaway"))
    card_y = top_y + (0.30 if has_takeaway else 0.52)
    card_h = min(3.75, BODY_BOTTOM - card_y - (0.80 if has_takeaway else 0.25))

    for si, st in enumerate(steps):
        sx = MARGIN_X + si * (card_w + arrow_space)
        accent_top = palette["accent"] if si == n - 1 else (palette["secondary"] if si % 2 == 1 else palette["primary"])

        add_rect(slide, sx, card_y, card_w, card_h, fill_hex=palette["surface"], border_hex=palette["border"], rounded=True, radius=0.05)
        add_rect(slide, sx, card_y, card_w, 0.11, fill_hex=accent_top)

        badge_sz = 0.68
        add_oval(slide, sx + (card_w - badge_sz) / 2, card_y + 0.34, badge_sz, accent_top)
        add_textbox(
            slide, sx + (card_w - badge_sz) / 2, card_y + 0.34, badge_sz, badge_sz,
            f"0{si + 1}", palette["headingFont"], 16, _contrast_fg(accent_top), bold=True,
            align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
        )
        if st.get("phase"):
            add_textbox(
                slide, sx + 0.16, card_y + 1.15, card_w - 0.32, 0.28,
                str(st["phase"]).upper(), palette["bodyFont"], 10.5, accent_top, bold=True, align=PP_ALIGN.CENTER,
            )
        title_y = card_y + (1.46 if st.get("phase") else 1.24)
        p_title = _strip_leading_num(st.get("title") or "")
        p_tfs, p_test = _fit_font_size(p_title, card_w - 0.36, 0.90, 15.0, 11.5, line_spacing=1.12)
        p_th = max(0.56, min(0.95, p_test + 0.08))
        add_textbox(
            slide, sx + 0.18, title_y, card_w - 0.36, p_th,
            p_title, palette["headingFont"], p_tfs, palette["textPrimary"],
            bold=True, align=PP_ALIGN.CENTER, line_spacing=1.12,
        )
        p_detail = str(st.get("detail") or "")
        pd_y = title_y + p_th + 0.08
        pd_h = max(0.45, card_y + card_h - pd_y - 0.14)
        pd_fs, _ = _fit_font_size(p_detail, card_w - 0.36, pd_h, 12.2, 10.0, line_spacing=1.20)
        add_textbox(
            slide, sx + 0.18, pd_y, card_w - 0.36, pd_h,
            p_detail, palette["bodyFont"], pd_fs, palette["textSecondary"],
            align=PP_ALIGN.CENTER, line_spacing=1.20,
        )

        # Directional chevron arrow between cards
        if si < n - 1:
            ax_x = sx + card_w + 0.05
            ax_y = card_y + card_h / 2 - 0.18
            chev = slide.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW, Inches(ax_x), Inches(ax_y), Inches(0.26), Inches(0.36))
            chev.fill.solid()
            chev.fill.fore_color.rgb = rgb(palette["accent"])
            chev.line.fill.background()
            chev.shadow.inherit = False

    if spec.get("takeaway"):
        bar_y = card_y + card_h + 0.24
        if bar_y + 0.56 <= BODY_BOTTOM:
            add_rect(slide, MARGIN_X, bar_y, CONTENT_W, 0.54, fill_hex=palette["surfaceAlt"], border_hex=palette["border"], rounded=True, radius=0.12)
            add_textbox(
                slide, MARGIN_X + 0.24, bar_y, CONTENT_W - 0.48, 0.54,
                str(spec["takeaway"]), palette["bodyFont"], 12.5, palette["textPrimary"],
                bold=True, valign=MSO_ANCHOR.MIDDLE,
            )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_statistics_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    stats = (spec.get("stats") or [])[:4]
    if not stats:
        stats = [{"value": "0", "label": "Metric"}]
    n = len(stats)
    gap = 0.30
    card_w = (CONTENT_W - gap * (n - 1)) / n
    has_takeaway = bool(spec.get("takeaway"))
    card_y = top_y + 0.20
    avail_for_cards = BODY_BOTTOM - card_y - (0.98 if has_takeaway else 0.16)
    card_h = min(3.65 if has_takeaway else 4.25, max(2.75, avail_for_cards))

    for si, st in enumerate(stats):
        sx = MARGIN_X + si * (card_w + gap)
        top_bar = palette["accent"] if si == 0 else palette["primary"]
        val_fg = _ensure_wcag_color(top_bar, palette["surface"], 4.5)
        add_rect(slide, sx, card_y, card_w, card_h, fill_hex=palette["surface"], border_hex=palette["border"], rounded=True, radius=0.04)
        add_rect(slide, sx, card_y, card_w, 0.10, fill_hex=top_bar)

        val_text = str(st.get("value") or "")
        if n >= 4:
            val_size = 40 if len(val_text) <= 5 else (32 if len(val_text) <= 8 else (25 if len(val_text) <= 12 else 21))
        else:
            val_size = 44 if len(val_text) <= 6 else (34 if len(val_text) <= 10 else 26)
        val_size, _ = _fit_font_size(val_text, card_w - 0.40, 0.98, val_size, 18.0, line_spacing=1.08)
        add_textbox(
            slide, sx + 0.20, card_y + 0.34, card_w - 0.40, 1.00,
            val_text, palette["headingFont"], val_size, val_fg, bold=True, align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
        )

        if st.get("delta"):
            dtxt = str(st["delta"]).strip()
            dw = min(card_w - 0.56, max(1.05, len(dtxt) * 0.11 + 0.36))
            dx = sx + (card_w - dw) / 2
            delta_fg = _ensure_wcag_color(palette["accent"], palette["surfaceAlt"], 4.5)
            add_rect(slide, dx, card_y + 1.44, dw, 0.34, fill_hex=palette["surfaceAlt"], rounded=True, radius=0.45)
            add_textbox(
                slide, dx, card_y + 1.44, dw, 0.34,
                dtxt, palette["bodyFont"], 10.5, delta_fg, bold=True,
                align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
            )

        lbl_y = card_y + (1.92 if st.get("delta") else 1.54)
        lbl_text = str(st.get("label") or "")
        lbl_w = card_w - 0.42
        lbl_max_h = max(0.56, (card_y + card_h - lbl_y - (0.68 if st.get("detail") else 0.18)))
        lbl_start = 13.5 if len(lbl_text) <= 34 else (12.5 if len(lbl_text) <= 46 else 11.5)
        lbl_fs, lbl_est = _fit_font_size(lbl_text, lbl_w, lbl_max_h, lbl_start, 10.5, line_spacing=1.16)
        lbl_h = max(0.48, min(lbl_max_h, lbl_est + 0.10))
        add_textbox(
            slide, sx + 0.21, lbl_y, lbl_w, lbl_h,
            lbl_text, palette["headingFont"], lbl_fs, palette["textPrimary"],
            bold=True, align=PP_ALIGN.CENTER, line_spacing=1.16,
        )
        if st.get("detail"):
            detail_y = lbl_y + lbl_h + 0.10
            detail_h = max(0.36, card_y + card_h - detail_y - 0.18)
            detail_fs, _ = _fit_font_size(str(st["detail"]), lbl_w, detail_h, 11.5, 9.8, line_spacing=1.18)
            add_textbox(
                slide, sx + 0.21, detail_y, lbl_w, detail_h,
                str(st["detail"]), palette["bodyFont"], detail_fs, palette["textSecondary"],
                align=PP_ALIGN.CENTER, line_spacing=1.18,
            )

    if has_takeaway:
        bar_y = min(BODY_BOTTOM - 0.72, card_y + card_h + 0.26)
        add_rect(slide, MARGIN_X, bar_y, CONTENT_W, 0.70, fill_hex=palette["primary"], rounded=True, radius=0.06)
        add_rect(slide, MARGIN_X, bar_y, 0.12, 0.70, fill_hex=palette["accent"])
        add_textbox(
            slide, MARGIN_X + 0.34, bar_y, CONTENT_W - 0.60, 0.70,
            str(spec["takeaway"]), palette["bodyFont"], 13.0, _contrast_fg(palette["primary"]),
            bold=True, valign=MSO_ANCHOR.MIDDLE,
        )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_cards_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    cards = (spec.get("cards") or [])[:4]
    if not cards:
        cards = [{"title": "Point", "body": ""}]
    n = len(cards)
    h = BODY_BOTTOM - top_y - 0.18

    if n <= 3:
        gap = 0.32
        cw = (CONTENT_W - gap * (n - 1)) / n
        positions = [(MARGIN_X + i * (cw + gap), top_y + 0.12, cw, h) for i in range(n)]
    else:
        gap_x, gap_y = 0.32, 0.28
        cw = (CONTENT_W - gap_x) / 2
        ch = (h - gap_y) / 2
        positions = [
            (MARGIN_X, top_y + 0.08, cw, ch),
            (MARGIN_X + cw + gap_x, top_y + 0.08, cw, ch),
            (MARGIN_X, top_y + 0.08 + ch + gap_y, cw, ch),
            (MARGIN_X + cw + gap_x, top_y + 0.08 + ch + gap_y, cw, ch),
        ]

    icon_names = ["target", "chart", "bolt", "shield"]
    for i, (cx, cy, cw, ch) in enumerate(positions):
        card = cards[i]
        bar_col = palette["accent"] if i % 2 == 1 else palette["primary"]
        add_rect(slide, cx, cy, cw, ch, fill_hex=palette["surface"], border_hex=palette["border"], rounded=True, radius=0.04)
        add_rect(slide, cx, cy, cw, 0.08, fill_hex=bar_col)

        icon_buf = render_icon_badge(card.get("icon") or icon_names[i % len(icon_names)], bar_col, "#FFFFFF")
        icon_sz = 0.56
        slide.shapes.add_picture(icon_buf, Inches(cx + 0.28), Inches(cy + 0.26), width=Inches(icon_sz), height=Inches(icon_sz))

        badge_txt = str(card.get("badge") or "").strip().upper()
        c_title = str(card.get("title") or "")
        c_body = str(card.get("body") or "")
        if n <= 3:
            if badge_txt:
                badge_w = min(cw - 1.28, max(1.15, len(badge_txt) * 0.095 + 0.24))
                add_textbox(
                    slide, cx + cw - 0.28 - badge_w, cy + 0.32, badge_w, 0.30,
                    badge_txt, palette["bodyFont"], 10, bar_col, bold=True, align=PP_ALIGN.RIGHT,
                )
            ct_fs, ct_est = _fit_font_size(c_title, cw - 0.56, 0.88, 17.0, 13.0, line_spacing=1.12)
            ct_h = max(0.50, min(0.94, ct_est + 0.08))
            add_textbox(
                slide, cx + 0.28, cy + 1.00, cw - 0.56, ct_h,
                c_title, palette["headingFont"], ct_fs, palette["textPrimary"], bold=True, line_spacing=1.12,
            )
            cb_y = cy + 1.00 + ct_h + 0.10
            cb_h = max(0.60, cy + ch - cb_y - 0.18)
            cb_fs, _ = _fit_font_size(c_body, cw - 0.56, cb_h, 13.0, 10.0, line_spacing=1.24)
            add_textbox(
                slide, cx + 0.28, cb_y, cw - 0.56, cb_h,
                c_body, palette["bodyFont"], cb_fs, palette["textSecondary"], line_spacing=1.24,
            )
        else:
            text_x = cx + 1.02
            text_w = cw - 1.30
            if badge_txt:
                add_textbox(
                    slide, text_x, cy + 0.20, text_w, 0.24,
                    badge_txt, palette["bodyFont"], 10, bar_col, bold=True,
                    align=PP_ALIGN.LEFT, valign=MSO_ANCHOR.BOTTOM, line_spacing=1.0,
                )
                ct_fs, ct_est = _fit_font_size(c_title, text_w, 0.62, 15.5, 12.0, line_spacing=1.08)
                ct_h = max(0.42, min(0.66, ct_est + 0.06))
                add_textbox(
                    slide, text_x, cy + 0.46, text_w, ct_h,
                    c_title, palette["headingFont"], ct_fs, palette["textPrimary"],
                    bold=True, align=PP_ALIGN.LEFT, valign=MSO_ANCHOR.TOP, line_spacing=1.08,
                )
                body_top = max(cy + 1.00, cy + 0.46 + ct_h + 0.08)
            else:
                ct_fs, ct_est = _fit_font_size(c_title, text_w, 0.66, 16.0, 12.0, line_spacing=1.10)
                ct_h = max(0.48, min(0.70, ct_est + 0.06))
                add_textbox(
                    slide, text_x, cy + 0.26, text_w, ct_h,
                    c_title, palette["headingFont"], ct_fs, palette["textPrimary"],
                    bold=True, valign=MSO_ANCHOR.MIDDLE, line_spacing=1.10,
                )
                body_top = max(cy + 0.96, cy + 0.26 + ct_h + 0.08)
            cb_h = max(0.42, ch - (body_top - cy) - 0.14)
            cb_fs, _ = _fit_font_size(c_body, cw - 0.56, cb_h, 12.5, 10.0, line_spacing=1.20)
            add_textbox(
                slide, cx + 0.28, body_top, cw - 0.56, cb_h,
                c_body, palette["bodyFont"], cb_fs, palette["textSecondary"], line_spacing=1.20,
            )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_infographic_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    h = BODY_BOTTOM - top_y
    cards = (spec.get("cards") or [])[:6]
    if not cards:
        cards = [{"title": "Pillar 1", "body": ""}]

    hub_w = 6.9
    hub_buf = render_infographic_hub_png(spec.get("centerLabel") or "NEXUS", cards, palette, hub_w, h)
    slide.shapes.add_picture(hub_buf, Inches(MARGIN_X), Inches(top_y), width=Inches(hub_w), height=Inches(h))

    # Right structured legend cards (supports all 2..6 cards so cmd_inspect never reports MISSING_CONTENT)
    rx = MARGIN_X + hub_w + 0.34
    rw = CONTENT_W - hub_w - 0.34
    n = len(cards)
    if n > 4:
        cols = 2
        rows = math.ceil(n / cols)
        col_gap = 0.16
        row_gap = 0.14
        col_w = (rw - col_gap) / 2
        item_h = (h - row_gap * (rows - 1)) / rows
        for i in range(n):
            c = cards[i]
            ci = i % cols
            ri = i // cols
            ix = rx + ci * (col_w + col_gap)
            iy = top_y + ri * (item_h + row_gap)
            add_rect(slide, ix, iy, col_w, item_h, fill_hex=palette["surface"], border_hex=palette["border"], rounded=True, radius=0.05)
            add_rect(slide, ix, iy, 0.06, item_h, fill_hex=palette["accent"] if i % 2 == 1 else palette["primary"])
            it_text = f"{i + 1}. {_strip_leading_num(c.get('title', ''))}"
            it_fs, it_est = _fit_font_size(it_text, col_w - 0.24, max(0.24, item_h * 0.42), 11.0, 9.5, line_spacing=1.08)
            it_h = max(0.24, min(item_h * 0.46, it_est + 0.04))
            add_textbox(slide, ix + 0.16, iy + 0.07, col_w - 0.24, it_h, it_text, palette["headingFont"], it_fs, palette["textPrimary"], bold=True, line_spacing=1.08)
            ib_text = str(c.get("body") or "")
            ib_y = iy + 0.07 + it_h + 0.03
            ib_h = max(0.20, iy + item_h - ib_y - 0.06)
            ib_fs, _ = _fit_font_size(ib_text, col_w - 0.24, ib_h, 10.0, 9.0, line_spacing=1.12)
            add_textbox(slide, ix + 0.16, ib_y, col_w - 0.24, ib_h, ib_text, palette["bodyFont"], ib_fs, palette["textSecondary"], line_spacing=1.12)
    else:
        item_gap = 0.16
        item_h = (h - item_gap * (n - 1)) / n

        for i in range(n):
            c = cards[i]
            iy = top_y + i * (item_h + item_gap)
            add_rect(slide, rx, iy, rw, item_h, fill_hex=palette["surface"], border_hex=palette["border"], rounded=True, radius=0.05)
            add_rect(slide, rx, iy, 0.08, item_h, fill_hex=palette["accent"] if i % 2 == 1 else palette["primary"])
            it_text = f"{i + 1}. {_strip_leading_num(c.get('title', ''))}"
            it_fs, it_est = _fit_font_size(it_text, rw - 0.34, max(0.28, item_h * 0.42), 12.5, 10.5, line_spacing=1.10)
            it_h = max(0.28, min(item_h * 0.46, it_est + 0.05))
            add_textbox(
                slide, rx + 0.22, iy + 0.08, rw - 0.34, it_h,
                it_text, palette["headingFont"], it_fs, palette["textPrimary"], bold=True, line_spacing=1.10,
            )
            ib_text = str(c.get("body") or "")
            ib_y = iy + 0.08 + it_h + 0.04
            ib_h = max(0.24, iy + item_h - ib_y - 0.08)
            ib_fs, _ = _fit_font_size(ib_text, rw - 0.34, ib_h, 11.0, 9.8, line_spacing=1.15)
            add_textbox(
                slide, rx + 0.22, ib_y, rw - 0.34, ib_h,
                ib_text, palette["bodyFont"], ib_fs, palette["textSecondary"], line_spacing=1.15,
            )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_chart_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    h = BODY_BOTTOM - top_y
    has_insights = bool(spec.get("insightPoints") or spec.get("insightTitle"))
    chart_w = 7.85 if has_insights else CONTENT_W

    # Chart card container
    add_rect(slide, MARGIN_X, top_y, chart_w, h, fill_hex=palette["surface"], border_hex=palette["border"], rounded=True, radius=0.03)
    chart_buf = render_chart_png(spec.get("chart") or {}, palette, chart_w - 0.36, h - 0.32)
    slide.shapes.add_picture(chart_buf, Inches(MARGIN_X + 0.18), Inches(top_y + 0.16), width=Inches(chart_w - 0.36), height=Inches(h - 0.32))

    if has_insights:
        rx = MARGIN_X + chart_w + 0.34
        rw = CONTENT_W - chart_w - 0.34
        add_rect(slide, rx, top_y, rw, h, fill_hex=palette["primary"], rounded=True, radius=0.03)
        add_rect(slide, rx, top_y, rw, 0.10, fill_hex=palette["accent"])
        add_textbox(
            slide, rx + 0.28, top_y + 0.30, rw - 0.56, 0.46,
            spec.get("insightTitle") or "Key Insights", palette["headingFont"], 17, palette["textOnPrimary"], bold=True,
        )
        insight_bullet_color = (
            palette["accent"]
            if _wcag_contrast_rgb(hex_to_rgb_tuple(palette["accent"]), hex_to_rgb_tuple(palette["primary"])) >= 4.5
            else palette["textOnPrimary"]
        )
        add_bullets(
            slide, rx + 0.28, top_y + 0.90, rw - 0.56, h - 1.12,
            spec.get("insightPoints") or [], palette["bodyFont"], 13, palette["textOnPrimary"], insight_bullet_color, space_after_pt=11,
        )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


def build_quote_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["primary"] if not is_dark_hex(palette["bg"]) else palette["surface"])
    text_main = palette["textOnPrimary"] if not is_dark_hex(palette["bg"]) else palette["textPrimary"]
    text_muted = "#CBD5E1" if not is_dark_hex(palette["bg"]) else palette["textSecondary"]

    add_rect(slide, 0, 0, SLIDE_W, 0.10, fill_hex=palette["accent"])
    qtitle = (spec.get("title") or "").strip()
    qsubtitle = (spec.get("subtitle") or "").strip()
    if qtitle:
        add_textbox(
            slide, 1.2, 0.52, SLIDE_W - 2.4, 0.52,
            qtitle, palette["headingFont"], 22, palette["accent"], bold=True, align=PP_ALIGN.CENTER,
        )
    if qsubtitle:
        add_textbox(
            slide, 1.2, 1.04, SLIDE_W - 2.4, 0.36,
            qsubtitle, palette["bodyFont"], 13, text_muted, align=PP_ALIGN.CENTER,
        )
    quote_glyph_y = 1.48 if (qtitle or qsubtitle) else 1.05
    add_textbox(
        slide, SLIDE_W / 2 - 0.6, quote_glyph_y, 1.2, 0.78,
        "“", "Georgia", 72, palette["accent"], bold=True, line_spacing=0.8, align=PP_ALIGN.CENTER,
    )
    qtext = (spec.get("quoteText") or spec.get("title") or "").strip()
    qsize = 26 if len(qtext) <= 130 else 21
    qtext_y = quote_glyph_y + 0.96
    add_textbox(
        slide, 1.45, qtext_y, SLIDE_W - 2.9, 5.02 - qtext_y,
        qtext, palette["headingFont"], qsize, text_main, italic=True, line_spacing=1.28,
        align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
    )
    add_rect(slide, SLIDE_W / 2 - 0.75, 5.20, 1.5, 0.055, fill_hex=palette["accent"])
    if spec.get("quoteAuthor"):
        add_textbox(
            slide, 1.5, 5.42, SLIDE_W - 3.0, 0.40,
            str(spec["quoteAuthor"]), palette["bodyFont"], 15, palette["accent"], bold=True, align=PP_ALIGN.CENTER,
        )
    if spec.get("quoteRole"):
        add_textbox(
            slide, 1.5, 5.82, SLIDE_W - 3.0, 0.34,
            str(spec["quoteRole"]), palette["bodyFont"], 12.5, text_muted, align=PP_ALIGN.CENTER,
        )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette, on_dark=True)


def build_conclusion_slide(slide, spec, palette, idx, total):
    bg_dark = palette["primary"] if not is_dark_hex(palette["bg"]) else palette["surface"]
    text_main = palette["textOnPrimary"] if not is_dark_hex(palette["bg"]) else palette["textPrimary"]
    text_muted = "#CBD5E1" if not is_dark_hex(palette["bg"]) else palette["textSecondary"]
    set_slide_bg(slide, bg_dark)

    add_rect(slide, 0, 0, SLIDE_W, 0.10, fill_hex=palette["accent"])
    kicker = (spec.get("kicker") or "SUMMARY & NEXT STEPS").strip().upper()
    badges = [str(b).strip() for b in (spec.get("badges") or []) if str(b).strip()][:4]
    kicker_w = CONTENT_W * 0.55 if badges else CONTENT_W
    add_textbox(slide, MARGIN_X, 0.72, kicker_w, 0.30, kicker, palette["bodyFont"], 11.5, palette["accent"], bold=True)
    if badges:
        bx = SLIDE_W - MARGIN_X
        for btxt in reversed(badges):
            bw = min(2.2, max(1.0, len(btxt) * 0.11 + 0.42))
            bx -= bw
            if bx < MARGIN_X + kicker_w + 0.15:
                break
            add_rect(slide, bx, 0.66, bw, 0.36, fill_hex=None, border_hex=palette["accent"], border_pt=1.1, rounded=True, radius=0.45)
            add_textbox(
                slide, bx + 0.06, 0.66, bw - 0.12, 0.36,
                btxt, palette["bodyFont"], 10.5, text_main, bold=True,
                align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
            )
            bx -= 0.14
    conc_title = str(spec.get("title") or "Key Takeaways")
    ctitle_fs, ctitle_est = _fit_font_size(conc_title, CONTENT_W, 1.02, 32.0, 24.0, line_spacing=1.08)
    ctitle_h = max(0.56, min(1.06, ctitle_est + 0.08))
    add_textbox(
        slide, MARGIN_X, 1.05, CONTENT_W, ctitle_h,
        conc_title, palette["headingFont"], ctitle_fs, text_main, bold=True, line_spacing=1.08,
    )
    after_title_y = 1.05 + ctitle_h + 0.10
    if spec.get("subtitle"):
        csub_txt = str(spec["subtitle"])
        csub_fs, csub_est = _fit_font_size(csub_txt, CONTENT_W, 0.56, 14.5, 11.5, line_spacing=1.15)
        csub_h = max(0.36, min(0.60, csub_est + 0.06))
        add_textbox(slide, MARGIN_X, after_title_y, CONTENT_W, csub_h, csub_txt, palette["bodyFont"], csub_fs, text_muted, line_spacing=1.15)
        after_title_y += csub_h + 0.12

    cards = (spec.get("cards") or [])[:3]
    if not cards and spec.get("bullets"):
        cards = [{"title": "", "body": _strip_leading_num(b)} for b in (spec.get("bullets") or [])[:3]]
    if cards:
        n = len(cards)
        gap = 0.34
        cw = (CONTENT_W - gap * (n - 1)) / n
        cy = max(2.65, after_title_y + 0.16)
        max_card_bottom = 5.72 if spec.get("takeaway") else 6.42
        ch = max(2.20, min(2.90, max_card_bottom - cy))
        card_bg = palette["secondary"] if not is_dark_hex(palette["bg"]) else palette["surfaceAlt"]
        for i, c in enumerate(cards):
            cx = MARGIN_X + i * (cw + gap)
            add_rect(slide, cx, cy, cw, ch, fill_hex=card_bg, rounded=True, radius=0.04)
            add_rect(slide, cx, cy, cw, 0.08, fill_hex=palette["accent"])
            add_textbox(
                slide, cx + 0.28, cy + 0.26, cw - 0.56, 0.44,
                f"0{i + 1}", palette["headingFont"], 22, palette["accent"], bold=True,
            )
            raw_title = str(c.get("title") or "").strip()
            clean_title = "" if raw_title in (f"0{i + 1}", str(i + 1)) else _strip_leading_num(raw_title)
            body_text = _strip_leading_num(c.get("body") or "") if not clean_title else str(c.get("body") or "")
            if clean_title:
                ct_fs, ct_est = _fit_font_size(clean_title, cw - 0.56, 0.72, 16.0, 12.0, line_spacing=1.10)
                ct_h = max(0.44, min(0.76, ct_est + 0.06))
                add_textbox(
                    slide, cx + 0.28, cy + 0.76, cw - 0.56, ct_h,
                    clean_title, palette["headingFont"], ct_fs, text_main, bold=True, line_spacing=1.10,
                )
                cb_y = cy + 0.76 + ct_h + 0.08
                cb_h = max(0.48, cy + ch - cb_y - 0.14)
                cb_fs, _ = _fit_font_size(body_text, cw - 0.56, cb_h, 12.8, 10.0, line_spacing=1.22)
                add_textbox(
                    slide, cx + 0.28, cb_y, cw - 0.56, cb_h,
                    body_text, palette["bodyFont"], cb_fs, text_muted, line_spacing=1.22,
                )
            else:
                cb_h = max(0.60, ch - 1.02)
                cb_fs, _ = _fit_font_size(body_text, cw - 0.56, cb_h, 13.5, 10.0, line_spacing=1.25)
                add_textbox(
                    slide, cx + 0.28, cy + 0.86, cw - 0.56, cb_h,
                    body_text, palette["bodyFont"], cb_fs, text_muted, line_spacing=1.25,
                )

    if spec.get("takeaway"):
        add_rect(slide, MARGIN_X, 5.95, CONTENT_W, 0.62, fill_hex=palette["accent"], rounded=True, radius=0.08)
        add_textbox(
            slide, MARGIN_X + 0.3, 5.95, CONTENT_W - 0.6, 0.62,
            str(spec["takeaway"]), palette["headingFont"], 14, _contrast_fg(palette["accent"]), bold=True,
            align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE,
        )
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette, on_dark=True)


_LEADING_NUM_RE = re.compile(r"^\s*\d{1,2}(?:[\.\):]|\s+[-–—])\s*")


def _strip_leading_num(text: str) -> str:
    raw = str(text or "")
    cleaned = raw.strip()
    for _ in range(4):
        nxt = _LEADING_NUM_RE.sub("", cleaned).strip()
        if nxt == cleaned:
            break
        cleaned = nxt
    return cleaned if cleaned else raw.strip()


def build_sources_slide(slide, spec, palette, idx, total):
    set_slide_bg(slide, palette["bg"])
    top_y = add_header(slide, spec, palette)
    entries = [s for s in (spec.get("sources") or []) if isinstance(s, dict) and str(s.get("title") or "").strip() and str(s.get("url") or "").strip()][:14]
    bullets = [str(b).strip() for b in (spec.get("bullets") or []) if str(b).strip()][:14]

    body_h = BODY_BOTTOM - top_y
    if entries:
        cols = 2 if len(entries) > 6 else 1
        rows = math.ceil(len(entries) / cols)
        gap_x = 0.42
        col_w = (CONTENT_W - gap_x * (cols - 1)) / cols
        row_h = min(0.86, max(0.56, (body_h - 0.16) / max(1, rows)))
        for i, entry in enumerate(entries):
            c_idx = i // rows
            r_idx = i % rows
            x = MARGIN_X + c_idx * (col_w + gap_x)
            y = top_y + 0.08 + r_idx * row_h
            num_label = f"[{entry.get('id') or (i + 1)}]"
            url = str(entry["url"]).strip()
            title = str(entry["title"]).strip()
            pub = str(entry.get("publisher") or "").strip()

            add_rect(slide, x, y, col_w, row_h - 0.10, fill_hex=palette["surface"], border_hex=palette["border"], border_pt=0.65, rounded=True, radius=0.04)
            add_textbox(slide, x + 0.14, y + 0.08, 0.56, row_h - 0.24, num_label, palette["headingFont"], 11.5, palette["accent"], bold=True, valign=MSO_ANCHOR.MIDDLE)

            tb = slide.shapes.add_textbox(Inches(x + 0.72), Inches(y + 0.07), Inches(col_w - 0.88), Inches(row_h - 0.22))
            tf = tb.text_frame
            tf.word_wrap = True
            tf.vertical_anchor = MSO_ANCHOR.MIDDLE
            p1 = tf.paragraphs[0]
            p1.space_after = Pt(1)
            r_title = p1.add_run()
            r_title.text = f"{title[:92]}{' — ' + pub if pub else ''}"
            r_title.font.name = palette["bodyFont"]
            r_title.font.size = Pt(10.8)
            r_title.font.bold = True
            r_title.font.color.rgb = rgb(palette["textPrimary"])

            p2 = tf.add_paragraph()
            r_url = p2.add_run()
            r_url.text = url[:100]
            r_url.font.name = palette["bodyFont"]
            r_url.font.size = Pt(9.8)
            r_url.font.color.rgb = rgb(palette["secondary"])
            if url.lower().startswith(("http://", "https://")):
                r_url.hyperlink.address = url
    elif bullets:
        add_bullets(slide, MARGIN_X, top_y + 0.15, CONTENT_W, body_h - 0.2, bullets, palette["bodyFont"], 12.5, palette["textPrimary"], palette["accent"], space_after_pt=10)
    add_footer(slide, idx, total, spec.get("footerLabel") or "", palette)


LAYOUT_BUILDERS = {
    "hero": build_hero_slide,
    "split": build_split_slide,
    "image_text": build_image_text_slide,
    "comparison": build_comparison_slide,
    "timeline": build_timeline_slide,
    "process_diagram": build_process_diagram_slide,
    "statistics": build_statistics_slide,
    "cards": build_cards_slide,
    "infographic": build_infographic_slide,
    "chart": build_chart_slide,
    "quote": build_quote_slide,
    "conclusion": build_conclusion_slide,
    "sources": build_sources_slide,
}


# ---------------------------------------------------------------------------
# Isolated PowerPoint COM helpers (never kill/close pre-existing user instances)
# ---------------------------------------------------------------------------

def _list_powerpnt_pids() -> set[int]:
    from ppt_com_helper import list_powerpnt_pids
    return list_powerpnt_pids()


def _is_pid_alive(pid: Optional[int]) -> bool:
    from ppt_com_helper import is_pid_alive
    return is_pid_alive(pid)


def _open_isolated_powerpoint():
    from ppt_com_helper import open_powerpoint_session
    session = open_powerpoint_session()
    return session["app"], session["com_pid"], session["before_pids"], session


def _close_isolated_powerpoint(session, pres) -> bool:
    from ppt_com_helper import close_powerpoint_session
    return close_powerpoint_session(session, pres)


def apply_powerpoint_effects(pptx_path: str, effects: Dict[str, Any]) -> Dict[str, Any]:
    if not effects or effects.get("enabled") is False:
        return {"applied": False, "reason": "Effects disabled"}
    if os.name != "nt":
        return {"applied": False, "reason": "Windows PowerPoint COM not available on this OS"}
    transition_name = str(effects.get("transition") or "fade").lower()
    transition_effect = PP_EFFECT_MAP.get(transition_name, PP_EFFECT_MAP["fade"])
    duration = float(effects.get("transitionDurationSec") or 0.45)
    entrance = str(effects.get("entranceAnimations") or "subtle").lower()

    app = None
    pres = None
    session = None
    isolated_pid = None
    from ppt_com_helper import powerpoint_com_mutex
    try:
        with powerpoint_com_mutex():
            try:
                app, isolated_pid, _before_pids, session = _open_isolated_powerpoint()
                abs_path = os.path.abspath(pptx_path)
                pres = app.Presentations.Open(abs_path, ReadOnly=False, Untitled=False, WithWindow=False)
                for s_idx in range(1, pres.Slides.Count + 1):
                    sl = pres.Slides(s_idx)
                    if transition_effect != 0:
                        sl.SlideShowTransition.EntryEffect = transition_effect
                        sl.SlideShowTransition.Duration = duration
                    if entrance == "subtle":
                        seq = sl.TimeLine.MainSequence
                        added = 0
                        for shp in sl.Shapes:
                            # Subtle fade entrance for up to 3 primary text/content shapes per slide
                            if added >= 3:
                                break
                            try:
                                if shp.HasTextFrame and shp.TextFrame.HasText:
                                    txt = shp.TextFrame.TextRange.Text.strip()
                                    if len(txt) >= 6 and shp.Top < Inches(6.6).pt:
                                        trigger = MSO_ANIM_TRIGGER_WITH_PREV if added == 0 else MSO_ANIM_TRIGGER_AFTER_PREV
                                        eff = seq.AddEffect(shp, MSO_ANIM_EFFECT_FADE, 0, trigger)
                                        eff.Timing.Duration = 0.35
                                        added += 1
                            except Exception:
                                continue
                pres.Save()
                return {"applied": True, "transition": transition_name, "entrance": entrance, "isolatedPid": isolated_pid}
            finally:
                _close_isolated_powerpoint(session, pres)
    except Exception as exc:
        return {"applied": False, "error": str(exc), "isolatedPid": isolated_pid}


def cmd_build(spec_path: str, output_path: str) -> int:
    with open(spec_path, "r", encoding="utf-8") as f:
        spec = json.load(f)

    palette = get_palette(spec)
    prs = Presentation()
    prs.slide_width = Inches(SLIDE_W)
    prs.slide_height = Inches(SLIDE_H)
    blank_layout = prs.slide_layouts[6]

    # Metadata (strict PII guard: only set author when explicitly requested)
    prs.core_properties.title = str(spec.get("title") or "")
    prs.core_properties.subject = str((spec.get("plan") or {}).get("topic") or "")
    if spec.get("explicitAuthorRequested") is True and spec.get("author"):
        prs.core_properties.author = str(spec["author"]).strip()
    else:
        prs.core_properties.author = ""

    slides = spec.get("slides") or []
    total = len(slides)
    for i, sspec in enumerate(slides, start=1):
        slide = prs.slides.add_slide(blank_layout)
        layout = str(sspec.get("layout") or "split").lower()
        builder = LAYOUT_BUILDERS.get(layout, build_split_slide)
        render_spec = dict(sspec)
        if layout == "hero":
            render_spec.setdefault("subtitle", render_spec.get("content") or (spec.get("plan") or {}).get("coreThesis"))
            render_spec.setdefault("badges", render_spec.get("highlights"))
        builder(slide, render_spec, palette, i, total)

    out_dir = os.path.dirname(os.path.abspath(output_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    prs.save(output_path)

    effects_result = apply_powerpoint_effects(output_path, spec.get("effects") or {})
    result = {
        "ok": True,
        "outputPath": os.path.abspath(output_path),
        "slideCount": total,
        "bytes": os.path.getsize(output_path),
        "effects": effects_result,
    }
    print(json.dumps(result, ensure_ascii=False))
    return 0


def _wcag_contrast_rgb(rgb_a: Tuple[int, int, int], rgb_b: Tuple[int, int, int]) -> float:
    def _lum(c: Tuple[int, int, int]) -> float:
        vals = []
        for v in c:
            s = v / 255.0
            vals.append(s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4)
        return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2]
    la, lb = _lum(rgb_a), _lum(rgb_b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def _get_slide_bg_rgb(slide) -> Optional[Tuple[int, int, int]]:
    try:
        fill = slide.background.fill
        if fill and fill.type == 1 and fill.fore_color and fill.fore_color.rgb is not None:
            c = fill.fore_color.rgb
            return (int(c[0]), int(c[1]), int(c[2]))
    except Exception:
        pass
    return None


def _rects_overlap(a: Tuple[float, float, float, float], b: Tuple[float, float, float, float], tol: float = 0.08) -> bool:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    ix1 = max(ax1, bx1)
    iy1 = max(ay1, by1)
    ix2 = min(ax2, bx2)
    iy2 = min(ay2, by2)
    return (ix2 - ix1) > tol and (iy2 - iy1) > tol


def cmd_inspect(file_path: str, expected_spec_path: Optional[str] = None) -> int:
    issues: List[Dict[str, Any]] = []
    warnings: List[Dict[str, Any]] = []
    slides_info: List[Dict[str, Any]] = []

    if not os.path.isfile(file_path):
        print(json.dumps({"valid": False, "filePath": file_path, "slideCount": 0, "author": "",
                          "issues": [{"slide": 0, "severity": "error", "code": "MISSING_FILE", "message": "File does not exist."}],
                          "warnings": [], "slides": []}, ensure_ascii=False))
        return 0

    if not zipfile.is_zipfile(file_path):
        print(json.dumps({"valid": False, "filePath": file_path, "slideCount": 0, "author": "",
                          "issues": [{"slide": 0, "severity": "error", "code": "INVALID_OOXML", "message": "File is not a valid ZIP/OOXML PPTX archive."}],
                          "warnings": [], "slides": []}, ensure_ascii=False))
        return 0

    prs = Presentation(file_path)
    sw = prs.slide_width.inches
    sh = prs.slide_height.inches
    author = (prs.core_properties.author or "").strip()
    expected = None
    if expected_spec_path and os.path.isfile(expected_spec_path):
        with open(expected_spec_path, "r", encoding="utf-8") as f:
            expected = json.load(f)
        expected_slides = expected.get("slides") or []
        if len(expected_slides) != len(prs.slides):
            issues.append({"slide": 0, "severity": "error", "code": "SLIDE_COUNT_MISMATCH", "message": f"Expected {len(expected_slides)} slides, found {len(prs.slides)}."})

    placeholder_re = re.compile(r"^(?:column\s*\d+|title|subtitle|lorem ipsum(?: dolor sit amet)?|option [a-z]|key context|strategic impact|core takeaways|key insights|point|pillar \d+|phase \d+|milestone|step \d+|metric)$", re.I)
    extracted_text: List[str] = []
    slide_texts: List[str] = []

    for idx, slide in enumerate(prs.slides, start=1):
        text_boxes: List[Tuple[Tuple[float, float, float, float], Tuple[float, float, float, float], str]] = []
        solid_rects: List[Tuple[Tuple[float, float, float, float], Tuple[int, int, int]]] = []
        for s_bg in slide.shapes:
            if not s_bg.has_text_frame or not (s_bg.text_frame.text or "").strip():
                try:
                    sf_bg = s_bg.fill
                    if sf_bg and sf_bg.type == 1 and sf_bg.fore_color and sf_bg.fore_color.rgb is not None:
                        c_bg = sf_bg.fore_color.rgb
                        solid_rects.append(((s_bg.left.inches, s_bg.top.inches, s_bg.left.inches + s_bg.width.inches, s_bg.top.inches + s_bg.height.inches), (int(c_bg[0]), int(c_bg[1]), int(c_bg[2]))))
                except Exception:
                    pass
        total_text = ""
        slide_text = ""
        first_title = ""
        has_visual_chart = False
        bg_rgb = _get_slide_bg_rgb(slide)
        expected_layout = ""
        if expected:
            exp_slides = expected.get("slides") or []
            if idx <= len(exp_slides) and isinstance(exp_slides[idx - 1], dict):
                expected_layout = str(exp_slides[idx - 1].get("layout") or "")

        for shp in slide.shapes:
            l = shp.left.inches
            t = shp.top.inches
            w = shp.width.inches
            h = shp.height.inches
            r = l + w
            b = t + h

            # Out-of-bounds check (allow small tolerance for full-bleed accents)
            if l < -0.15 or t < -0.15 or r > sw + 0.15 or b > sh + 0.15:
                issues.append({
                    "slide": idx,
                    "severity": "error",
                    "code": "OUT_OF_BOUNDS",
                    "message": f"Shape '{shp.name}' exceeds slide bounds ({l:.2f},{t:.2f} -> {r:.2f},{b:.2f} on {sw:.2f}x{sh:.2f}).",
                })

            if getattr(shp, "has_chart", False):
                has_visual_chart = True
            if shp.shape_type == 13:  # MSO_SHAPE_TYPE.PICTURE
                has_visual_chart = True
                if w <= 0.05 or h <= 0.05:
                    issues.append({"slide": idx, "severity": "error", "code": "INVALID_IMAGE", "message": f"Picture '{shp.name}' has invalid dimensions ({w:.2f}x{h:.2f})."})
                else:
                    try:
                        img_blob = shp.image.blob
                        if not img_blob:
                            raise ValueError("empty image blob")
                        with Image.open(io.BytesIO(img_blob)) as im:
                            im.verify()
                    except Exception as img_err:
                        issues.append({"slide": idx, "severity": "error", "code": "INVALID_IMAGE", "message": f"Corrupt or unreadable image '{shp.name}': {img_err}"})

            if shp.has_text_frame:
                txt = shp.text_frame.text.strip()
                if txt:
                    total_text += txt + " "
                    if not first_title and len(txt) >= 3:
                        first_title = txt.splitlines()[0][:80]
                    text_boxes.append(((l, t, r, b), (l, t, r, b), txt))
                    extracted_text.append(txt)
                    slide_text += txt + " "
                    for line in txt.splitlines():
                        if placeholder_re.match(line.strip()) or re.search(r"\bcolumn\s*\d+\b", line, re.I):
                            issues.append({"slide": idx, "severity": "error", "code": "PLACEHOLDER_TEXT", "message": f"Placeholder text remains: '{line.strip()[:60]}'."})

                    # Check minimum font legibility & invisible text contrast
                    min_pt = None
                    max_pt = 12.0
                    shape_bg = None
                    try:
                        sf = shp.fill
                        if sf and sf.type == 1 and sf.fore_color and sf.fore_color.rgb is not None:
                            sc = sf.fore_color.rgb
                            shape_bg = (int(sc[0]), int(sc[1]), int(sc[2]))
                    except Exception:
                        pass
                    if shape_bg is None:
                        cx_mid = (l + r) / 2.0
                        cy_mid = (t + b) / 2.0
                        for (rl, rt, rr, rb), r_rgb in reversed(solid_rects):
                            if rl <= cx_mid <= rr and rt <= cy_mid <= rb:
                                shape_bg = r_rgb
                                break
                    eff_bg = shape_bg if shape_bg is not None else bg_rgb
                    for p in shp.text_frame.paragraphs:
                        for run in p.runs:
                            if run.font.size is not None:
                                sz = run.font.size.pt
                                min_pt = sz if min_pt is None else min(min_pt, sz)
                                max_pt = max(max_pt, sz)
                            if eff_bg is not None and run.text and run.text.strip() and run.text.strip() not in ("–", "—", "“", "”"):
                                try:
                                    rc = run.font.color.rgb if run.font.color and run.font.color.rgb is not None else None
                                    if rc is not None:
                                        fg = (int(rc[0]), int(rc[1]), int(rc[2]))
                                        cr = _wcag_contrast_rgb(fg, eff_bg)
                                        is_bullet_glyph = run.text.strip() in ("▪", "•")
                                        label = "Bullet" if is_bullet_glyph else f"Text '{run.text.strip()[:30]}'"
                                        if cr < 2.2:
                                            issues.append({"slide": idx, "severity": "error", "code": "INVISIBLE_TEXT", "message": f"{label} has critically low contrast ({cr:.2f}:1) against its background."})
                                        elif cr < 4.5 and (shape_bg is not None or is_bullet_glyph):
                                            warnings.append({"slide": idx, "severity": "warning", "code": "LOW_CONTRAST_TEXT", "message": f"{label} has low contrast ({cr:.2f}:1) against its background (< 4.5:1 WCAG AA)."})
                                except Exception:
                                    pass
                    if min_pt is not None and min_pt < 8.0:
                        issues.append({
                            "slide": idx,
                            "severity": "error",
                            "code": "ILLEGIBLE_FONT",
                            "message": f"Text '{txt[:35]}' uses illegible font ({min_pt:.1f}pt < 8pt).",
                        })
                    elif min_pt is not None and min_pt < 9.5:
                        warnings.append({
                            "slide": idx,
                            "severity": "warning",
                            "code": "SMALL_FONT",
                            "message": f"Text '{txt[:35]}' uses very small font ({min_pt:.1f}pt).",
                        })

                    # Wrapped text overflow check (updates effective bottom for overlap & bounds detection)
                    if w > 0.4 and h > 0.2:
                        p_line_spacings = [p.line_spacing for p in shp.text_frame.paragraphs if isinstance(p.line_spacing, (int, float)) and p.line_spacing >= 1.0]
                        eff_ls = max(1.12, max(p_line_spacings)) if p_line_spacings else 1.24
                        p_spaces = [p.space_after.pt for p in shp.text_frame.paragraphs if p.space_after is not None]
                        avg_sa = (sum(p_spaces) / len(p_spaces)) if p_spaces else 0.0
                        _, needed_h = _measure_text_height(txt, w, max_pt, line_spacing=eff_ls, space_after_pt=avg_sa)
                        eff_b = max(b, t + needed_h)
                        text_boxes[-1] = ((l, t, r, b), (l, t, r, eff_b), txt)
                        if eff_b > sh + 0.15 and len(txt) > 12:
                            issues.append({
                                "slide": idx,
                                "severity": "error",
                                "code": "OUT_OF_BOUNDS",
                                "message": f"Wrapped text exceeds bottom slide edge on '{txt[:40]}...' (bottom {eff_b:.2f}\" > {sh:.2f}\").",
                            })
                        if needed_h > h * 1.45 and len(txt) > 20:
                            issues.append({
                                "slide": idx,
                                "severity": "error",
                                "code": "TEXT_OVERFLOW",
                                "message": f"Severe text overflow on '{txt[:40]}...' (est {needed_h:.2f}\" vs box {h:.2f}\").",
                            })
                        elif needed_h > h * 1.25 and len(txt) > 20:
                            warnings.append({
                                "slide": idx,
                                "severity": "warning",
                                "code": "TEXT_OVERFLOW_RISK",
                                "message": f"Possible text overflow on '{txt[:40]}...' (est {needed_h:.2f}\" vs box {h:.2f}\").",
                            })

        if expected_layout == "chart" and not has_visual_chart:
            issues.append({"slide": idx, "severity": "error", "code": "BROKEN_CHART", "message": "Chart slide has no rendered chart or visual image."})

        # Pairwise text-bearing box overlap check (both declared bounds and estimated wrapped bounds)
        for i in range(len(text_boxes)):
            for j in range(i + 1, len(text_boxes)):
                ra, ea, ta = text_boxes[i]
                rb, eb, tb = text_boxes[j]
                if _rects_overlap(ra, rb, tol=0.14):
                    issues.append({
                        "slide": idx,
                        "severity": "error",
                        "code": "TEXT_OVERLAP",
                        "message": f"Overlapping text shapes: '{ta[:28]}' and '{tb[:28]}'.",
                    })
                elif len(ta.strip()) > 2 and len(tb.strip()) > 2 and _rects_overlap(ea, eb, tol=0.10):
                    issues.append({
                        "slide": idx,
                        "severity": "error",
                        "code": "EFFECTIVE_TEXT_OVERLAP",
                        "message": f"Wrapped text overflows onto adjacent text: '{ta[:28]}' -> '{tb[:28]}'.",
                    })

        if len(total_text.strip()) == 0:
            issues.append({
                "slide": idx,
                "severity": "error",
                "code": "EMPTY_SLIDE",
                "message": "Slide contains no readable text content.",
            })

        slides_info.append({
            "index": idx,
            "title": first_title,
            "shapeCount": len(slide.shapes),
            "textLength": len(total_text.strip()),
        })
        slide_texts.append(slide_text)

    if expected:
        def _norm_qa_text(s: str) -> str:
            return re.sub(r"[\s\W_]+", " ", s.casefold()).strip()
        optional_copy_keys = {"badges", "highlights", "kicker", "footerLabel", "badge"}
        required_keys = {"title", "subtitle", "content", "leftTitle", "rightTitle", "imageCaption", "takeaway", "quoteText", "quoteAuthor", "quoteRole", "heading", "body", "detail", "phase", "label", "value", "delta", "centerLabel", "bullets", "leftBullets", "rightBullets", "points", "insightPoints"}
        for idx, expected_slide in enumerate(expected.get("slides") or [], start=1):
            layout = str(expected_slide.get("layout") or "")
            actual = slides_info[idx - 1] if idx <= len(slides_info) else None
            raw_slide_text = slide_texts[idx - 1] if idx <= len(slide_texts) else ""
            slide_copy_norm = _norm_qa_text(raw_slide_text)
            title = str(expected_slide.get("title") or "").strip()
            if title and (actual is None or _norm_qa_text(title) not in slide_copy_norm):
                issues.append({"slide": idx, "severity": "error", "code": "MISSING_TITLE", "message": f"Expected title not found in extracted slide text: '{title[:80]}'."})

            def collect_copy(value: Any, key: str = "", target_optional: bool = False, in_sources: bool = False) -> List[str]:
                if key == "chart" or (layout == "infographic" and key == "centerLabel"):
                    return []
                if isinstance(value, str):
                    if not value.strip():
                        return []
                    is_opt = key in optional_copy_keys or (layout == "hero" and key == "content")
                    if target_optional:
                        return [value.strip()] if is_opt else []
                    if key in required_keys and not is_opt:
                        text = value.strip()
                        if in_sources and key == "title":
                            text = text[:92]
                        return [text]
                    return []
                if isinstance(value, list):
                    if layout == "sources" and key == "sources":
                        return [s for child in value[:14] for s in collect_copy(child, key, target_optional, True)]
                    cap = 4 if key in {"badges", "highlights", "stats"} else (3 if (layout == "conclusion" and key in {"cards", "bullets"}) else (5 if key == "steps" else len(value)))
                    return [s for child in value[:cap] for s in collect_copy(child, key, target_optional, in_sources)]
                if isinstance(value, dict):
                    return [s for ck, child in value.items() for s in collect_copy(child, ck, target_optional, in_sources)]
                return []

            for content in collect_copy(expected_slide, target_optional=False):
                norm_c = _norm_qa_text(content)
                if norm_c and norm_c not in slide_copy_norm:
                    issues.append({"slide": idx, "severity": "error", "code": "MISSING_CONTENT", "message": f"Required spec content not found in extracted slide text: '{content[:80]}'."})
            for opt_content in collect_copy(expected_slide, target_optional=True):
                norm_c = _norm_qa_text(opt_content)
                if norm_c and norm_c not in slide_copy_norm:
                    warnings.append({"slide": idx, "severity": "warning", "code": "OPTIONAL_CONTENT_OMITTED", "message": f"Optional spec element omitted or clipped: '{opt_content[:80]}'."})

    # Verify whether slide transitions & animations are actually saved in OOXML
    transitions_saved = 0
    animations_saved = 0
    try:
        with zipfile.ZipFile(file_path, "r") as zf:
            for name in zf.namelist():
                if name.startswith("ppt/slides/slide") and name.endswith(".xml"):
                    xml_txt = zf.read(name).decode("utf-8", errors="ignore")
                    if "<p:transition" in xml_txt:
                        transitions_saved += 1
                    if "<p:timing" in xml_txt and "<p:cTn" in xml_txt:
                        animations_saved += 1
    except Exception:
        pass

    result = {
        "valid": len([i for i in issues if i["severity"] == "error"]) == 0,
        "filePath": os.path.abspath(file_path),
        "slideCount": len(prs.slides),
        "author": author,
        "effectsSaved": {
            "transitionsCount": transitions_saved,
            "animationsCount": animations_saved,
        },
        "issues": issues,
        "warnings": warnings,
        "slides": slides_info,
    }
    print(json.dumps(result, ensure_ascii=False))
    return 0


def cmd_render_previews(file_path: str, output_dir: str, width: int, height: int) -> int:
    if os.name != "nt":
        print(json.dumps({"ok": False, "error": "Windows PowerPoint COM required for native slide preview export."}))
        return 1
    if not os.path.isfile(file_path):
        print(json.dumps({"ok": False, "error": f"File not found: {file_path}"}))
        return 1

    os.makedirs(output_dir, exist_ok=True)
    app = None
    pres = None
    session = None
    isolated_pid = None
    exited = True
    exported: List[Dict[str, Any]] = []
    from ppt_com_helper import powerpoint_com_mutex
    try:
        with powerpoint_com_mutex():
            try:
                app, isolated_pid, _before_pids, session = _open_isolated_powerpoint()
                abs_in = os.path.abspath(file_path)
                abs_out = os.path.abspath(output_dir)
                pres = app.Presentations.Open(abs_in, ReadOnly=True, Untitled=False, WithWindow=False)
                for s_idx in range(1, pres.Slides.Count + 1):
                    out_png = os.path.join(abs_out, f"slide_{s_idx:02d}.png")
                    pres.Slides(s_idx).Export(out_png, "PNG", int(width), int(height))
                    if os.path.isfile(out_png):
                        exported.append({
                            "index": s_idx,
                            "path": out_png,
                            "width": int(width),
                            "height": int(height),
                        })
                return_obj = {
                    "ok": len(exported) > 0,
                    "slides": exported,
                    "isolatedPid": isolated_pid,
                    "isolatedPidExited": True,
                }
            finally:
                exited = _close_isolated_powerpoint(session, pres)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc), "isolatedPid": isolated_pid}, ensure_ascii=False))
        return 1

    return_obj["isolatedPidExited"] = exited
    print(json.dumps(return_obj, ensure_ascii=False))
    return 0


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="NEXUS Presentation Design Engine")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_build = sub.add_parser("build")
    p_build.add_argument("--spec", required=True)
    p_build.add_argument("--output", required=True)

    p_inspect = sub.add_parser("inspect")
    p_inspect.add_argument("--file", required=True)
    p_inspect.add_argument("--expected-spec")

    p_render = sub.add_parser("render-previews")
    p_render.add_argument("--file", required=True)
    p_render.add_argument("--output-dir", required=True)
    p_render.add_argument("--width", type=int, default=1280)
    p_render.add_argument("--height", type=int, default=720)

    args = parser.parse_args()
    if args.cmd == "build":
        return cmd_build(args.spec, args.output)
    if args.cmd == "inspect":
        return cmd_inspect(args.file, args.expected_spec)
    if args.cmd == "render-previews":
        return cmd_render_previews(args.file, args.output_dir, args.width, args.height)
    return 1


if __name__ == "__main__":
    sys.exit(main())

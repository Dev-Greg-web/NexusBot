#!/usr/bin/env python3
"""Shared design tokens, artifact theme loader, watermark helpers, and chart renderer."""

from __future__ import annotations

import io
import json
import os
from typing import Any, Dict, List, Optional, Tuple

_HERE = os.path.dirname(os.path.abspath(__file__))
_THEMES_JSON_PATH = os.path.join(_HERE, "artifact_themes.json")

DEFAULT_THEME = "midnight_cobalt"


def _load_artifact_themes() -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    if os.path.isfile(_THEMES_JSON_PATH):
        with open(_THEMES_JSON_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        for item in data.get("themes") or []:
            tid = str(item.get("id") or "").strip().lower()
            if tid:
                result[tid] = dict(item)
    return result


ARTIFACT_THEMES: Dict[str, Dict[str, Any]] = _load_artifact_themes()

# Keep backward-compatible legacy theme names mapped cleanly
LEGACY_THEMES: Dict[str, Dict[str, str]] = {
    "executive_navy": {
        "primary": "#0F2544", "secondary": "#1E4E79", "accent": "#2563EB", "highlight": "#10B981",
        "surface": "#FFFFFF", "surfaceAlt": "#EFF4FA", "text": "#0F172A", "muted": "#475569",
        "border": "#CBD5E1", "insight": "#1D4ED8", "warning": "#B45309", "decision": "#047857",
        "risk": "#B91C1C", "headingFont": "Space Grotesk", "bodyFont": "Plus Jakarta Sans",
    },
    "editorial_warm": {
        "primary": "#3B2F2F", "secondary": "#7C5E4A", "accent": "#C26D3A", "highlight": "#0D9488",
        "surface": "#FFFDF9", "surfaceAlt": "#F7F1E8", "text": "#2D2424", "muted": "#7A6A5E",
        "border": "#E2D5C5", "insight": "#B45309", "warning": "#D97706", "decision": "#15803D",
        "risk": "#B91C1C", "headingFont": "Source Serif 4", "bodyFont": "IBM Plex Sans",
    },
    "tech_slate": {
        "primary": "#0F172A", "secondary": "#334155", "accent": "#0E7490", "highlight": "#6366F1",
        "surface": "#FFFFFF", "surfaceAlt": "#ECFEFF", "text": "#0F172A", "muted": "#475569",
        "border": "#A5F3FC", "insight": "#0E7490", "warning": "#A16207", "decision": "#0F766E",
        "risk": "#BE123C", "headingFont": "Space Grotesk", "bodyFont": "Inter",
    },
    "emerald_modern": {
        "primary": "#064E3B", "secondary": "#047857", "accent": "#059669", "highlight": "#D97706",
        "surface": "#FFFFFF", "surfaceAlt": "#ECFDF5", "text": "#062C22", "muted": "#3F6257",
        "border": "#A7F3D0", "insight": "#047857", "warning": "#B45309", "decision": "#065F46",
        "risk": "#B91C1C", "headingFont": "Sora", "bodyFont": "Inter",
    },
    "crimson_bold": {
        "primary": "#450A0A", "secondary": "#991B1B", "accent": "#DC2626", "highlight": "#F59E0B",
        "surface": "#FFFFFF", "surfaceAlt": "#FEF2F2", "text": "#1F1414", "muted": "#5C4747",
        "border": "#FECACA", "insight": "#991B1B", "warning": "#B45309", "decision": "#047857",
        "risk": "#B91C1C", "headingFont": "Outfit", "bodyFont": "DM Sans",
    },
    "minimal_mono": {
        "primary": "#18181B", "secondary": "#3F3F46", "accent": "#52525B", "highlight": "#10B981",
        "surface": "#FFFFFF", "surfaceAlt": "#F4F4F5", "text": "#09090B", "muted": "#52525B",
        "border": "#D4D4D8", "insight": "#27272A", "warning": "#B45309", "decision": "#047857",
        "risk": "#B91C1C", "headingFont": "Plus Jakarta Sans", "bodyFont": "Inter",
    },
    "midnight_dark": {
        "primary": "#E2E8F0", "secondary": "#94A3B8", "accent": "#38BDF8", "highlight": "#34D399",
        "surface": "#0B1120", "surfaceAlt": "#1E293B", "text": "#F8FAFC", "muted": "#CBD5E1",
        "border": "#334155", "insight": "#38BDF8", "warning": "#FBBF24", "decision": "#34D399",
        "risk": "#F87171", "headingFont": "Space Grotesk", "bodyFont": "Plus Jakarta Sans",
    },
    "nordic_clean": {
        "primary": "#1E3A5F", "secondary": "#475569", "accent": "#0369A1", "highlight": "#6366F1",
        "surface": "#F8FAFC", "surfaceAlt": "#E2E8F0", "text": "#0F172A", "muted": "#475569",
        "border": "#CBD5E1", "insight": "#0369A1", "warning": "#B45309", "decision": "#0F766E",
        "risk": "#BE123C", "headingFont": "Plus Jakarta Sans", "bodyFont": "Inter",
    },
}

THEMES: Dict[str, Dict[str, str]] = {
    **LEGACY_THEMES,
    **{k: {sk: str(sv) for sk, sv in v.items() if isinstance(sv, str)} for k, v in ARTIFACT_THEMES.items()},
}


def hex_to_rgb(hex_str: str) -> Tuple[int, int, int]:
    cleaned = str(hex_str or "#000000").strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        return (0, 0, 0)
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))


def is_dark_hex(hex_str: str) -> bool:
    r, g, b = hex_to_rgb(hex_str)
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255.0 < 0.52


def contrast_fg(bg_hex: str) -> str:
    return "#FFFFFF" if is_dark_hex(bg_hex) else "#0F172A"


def get_theme(theme_name: Optional[str] = None, custom_palette: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    key = str(theme_name or DEFAULT_THEME).strip().lower().replace(" ", "_")
    base = dict(THEMES.get(key) or THEMES.get(DEFAULT_THEME) or LEGACY_THEMES["executive_navy"])
    base.setdefault("highlight", base.get("decision", base.get("accent", "#10B981")))
    base.setdefault("headingFont", "Space Grotesk")
    base.setdefault("bodyFont", "Plus Jakarta Sans")
    if isinstance(custom_palette, dict):
        for k, v in custom_palette.items():
            if isinstance(v, str) and v.strip().startswith("#"):
                base[k] = v.strip()
    return base


def normalize_watermark(spec: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    wm = spec.get("watermark")
    if not isinstance(wm, dict) or not wm.get("enabled"):
        return None
    text = str(wm.get("text") or "").strip()
    if not text:
        return None
    position = str(wm.get("position") or "diagonal_center").strip().lower()
    size_preset = str(wm.get("sizePreset") or "medium").strip().lower()
    default_rot = -32 if position == "diagonal_center" else (-90 if position == "side_left" else (90 if position == "side_right" else 0))
    default_op = 0.06 if position in ("diagonal_center", "horizontal_center") else 0.35
    try:
        opacity = float(wm.get("opacity", default_op))
    except (TypeError, ValueError):
        opacity = default_op
    opacity = max(0.03, min(0.60, opacity))
    try:
        rotation = float(wm.get("rotation", default_rot))
    except (TypeError, ValueError):
        rotation = float(default_rot)
    rotation = max(-90.0, min(90.0, rotation))
    base_pt = 42.0 if position in ("diagonal_center", "horizontal_center") else 10.5
    if size_preset == "small":
        base_pt *= 0.72
    elif size_preset == "large":
        base_pt *= 1.38
    raw_scale = wm.get("scale")
    if raw_scale is not None:
        try:
            scale_val = float(raw_scale)
            if scale_val >= 6:
                font_pt = max(6.0, min(120.0, scale_val))
            else:
                font_pt = max(6.0, min(120.0, base_pt * scale_val))
        except (TypeError, ValueError):
            font_pt = base_pt
    else:
        font_pt = base_pt
    return {
        "enabled": True,
        "text": text,
        "position": position,
        "sizePreset": size_preset,
        "fontPt": round(font_pt, 1),
        "opacity": round(opacity, 3),
        "rotation": round(rotation, 1),
        "replaceFooter": bool(wm.get("replaceFooter", False)),
    }


def _chart_colors(palette: Dict[str, str], count: int) -> List[str]:
    base = [
        palette.get("accent", "#2563EB"),
        palette.get("highlight", "#10B981"),
        palette.get("secondary", "#1E3A8A"),
        palette.get("warning", "#F59E0B"),
        palette.get("risk", "#EF4444"),
        palette.get("primary", "#0F172A"),
    ]
    return [base[i % len(base)] for i in range(max(1, count))]


def render_chart_png(
    chart_spec: Dict[str, Any],
    palette: Optional[Dict[str, str]] = None,
    width_in: float = 6.8,
    height_in: float = 2.4,
    dpi: int = 260,
) -> bytes:
    """Render modern rounded bar, barh, line, donut, or grouped_bar chart to PNG bytes."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.patches import FancyBboxPatch
    import numpy as np

    plt.rcParams.update({
        "font.family": "sans-serif",
        "font.sans-serif": ["Segoe UI", "DejaVu Sans", "Arial"],
        "axes.unicode_minus": False,
    })

    pal = palette or get_theme()
    kind = str(chart_spec.get("chartType") or chart_spec.get("type") or chart_spec.get("kind") or "bar").lower()
    if kind == "chart":
        kind = "bar"
    title = str(chart_spec.get("title") or "").strip()
    ylabel = str(chart_spec.get("ylabel") or "").strip()
    labels = [str(x) for x in (chart_spec.get("labels") or [])]
    raw_values = chart_spec.get("values") or []
    series = chart_spec.get("series") or []
    if not raw_values and isinstance(series, list) and series and kind in ("bar", "barh", "line", "donut"):
        if isinstance(series[0], dict):
            raw_values = series[0].get("values") or []
    values = [float(x) for x in raw_values]
    if not labels or (kind != "grouped_bar" and not values) or (kind == "grouped_bar" and (not isinstance(series, list) or not series)):
        raise ValueError("Chart requires non-empty labels and numeric values.")

    fig, ax = plt.subplots(figsize=(width_in, height_in), dpi=dpi)
    fig.patch.set_facecolor(pal["surface"])
    ax.set_facecolor(pal["surface"])
    txt_col = pal["text"]
    muted = pal["muted"]
    grid_col = pal["border"]

    if kind == "donut":
        colors_list = _chart_colors(pal, len(values))
        ax.pie(
            values, labels=labels, autopct="%1.0f%%", startangle=90, colors=colors_list,
            wedgeprops={"width": 0.42, "edgecolor": pal["surface"], "linewidth": 2},
            textprops={"color": txt_col, "fontsize": 7.5},
        )
        ax.axis("equal")
    elif kind == "barh":
        y = np.arange(len(labels))
        colors_list = _chart_colors(pal, len(values))
        ax.barh(y, values, color=colors_list[0] if len(values) > 6 else colors_list, height=0.58, zorder=3)
        max_v = max(values) if values else 1.0
        for yi, v in zip(y, values):
            ax.text(v + max_v * 0.02, yi, f"{v:g}", va="center", ha="left", fontsize=7, fontweight="bold", color=txt_col)
        ax.set_xlim(0, max_v * 1.22)
        ax.set_yticks(y)
        ax.set_yticklabels(labels, fontsize=7.5, color=txt_col)
        ax.invert_yaxis()
        ax.grid(axis="x", linestyle="--", linewidth=0.6, color=grid_col, zorder=0)
    elif kind == "line":
        x = np.arange(len(labels))
        ax.fill_between(x, 0, values, color=pal["accent"], alpha=0.09, zorder=1)
        ax.plot(x, values, marker="o", markersize=4.6, markerfacecolor="white",
                markeredgewidth=1.9, linewidth=2.4, color=pal["accent"], zorder=3,
                label=title or None)
        max_v = max(values) if values else 1.0
        ax.set_ylim(0, max_v * 1.22)
        ax.set_xticks(x)
        ax.set_xticklabels(labels, fontsize=7.3, color=txt_col)
        ax.grid(axis="y", linestyle="--", linewidth=0.6, color=grid_col, zorder=0)
    elif kind == "grouped_bar":
        n_s = len(series)
        w = 0.72 / max(1, n_s)
        x = np.arange(len(labels))
        s_colors = _chart_colors(pal, n_s)
        max_v = 0.0
        for idx, s in enumerate(series):
            s_vals = [float(v) for v in (s.get("values") or [])][:len(labels)]
            if s_vals:
                max_v = max(max_v, max(s_vals))
            for i, val in enumerate(s_vals):
                bx = x[i] + (idx - (n_s - 1) / 2.0) * w - w / 2.0
                rect = FancyBboxPatch(
                    (bx, 0), w * 0.92, val,
                    boxstyle="round,pad=0,rounding_size=0.035",
                    facecolor=s_colors[idx], edgecolor="none", zorder=3,
                )
                ax.add_patch(rect)
                ax.text(bx + w * 0.46, val + max(1.0, max_v * 0.025), f"{val:g}",
                        ha="center", va="bottom", fontsize=6.4, fontweight="bold", color=txt_col)
            ax.bar([], [], color=s_colors[idx], label=str(s.get("name") or f"Seria {idx+1}"))
        ax.set_xlim(-0.58, len(labels) - 0.42)
        ax.set_ylim(0, max(1.0, max_v) * 1.24)
        ax.set_xticks(x)
        ax.set_xticklabels(labels, fontsize=7.3, color=txt_col)
        ax.grid(axis="y", linestyle="--", linewidth=0.6, color=grid_col, zorder=0)
        ax.legend(frameon=False, fontsize=7.2, loc="lower left", bbox_to_anchor=(0, 1.03), ncol=min(4, n_s), handlelength=1.2)
    else:
        x = np.arange(len(labels))
        w = 0.56
        max_v = max(values) if values else 1.0
        bar_cols = _chart_colors(pal, len(values))
        for i, val in enumerate(values):
            rect = FancyBboxPatch(
                (x[i] - w / 2.0, 0), w, val,
                boxstyle="round,pad=0,rounding_size=0.045",
                facecolor=bar_cols[i] if len(values) <= 6 else pal["accent"], edgecolor="none", zorder=3,
            )
            ax.add_patch(rect)
            ax.text(x[i], val + max_v * 0.03, f"{val:g}", ha="center", va="bottom", fontsize=7.0, fontweight="bold", color=txt_col)
        ax.set_xlim(-0.58, len(labels) - 0.42)
        ax.set_ylim(0, max_v * 1.24)
        ax.set_xticks(x)
        ax.set_xticklabels(labels, fontsize=7.3, color=txt_col)
        ax.grid(axis="y", linestyle="--", linewidth=0.6, color=grid_col, zorder=0)

    if ylabel and kind != "donut":
        ax.set_ylabel(ylabel, fontsize=7.3, color=muted, labelpad=6)
    if title and kind != "grouped_bar":
        ax.set_title(title, fontsize=9.0, fontweight="bold", color=pal["primary"], pad=12, loc="left")
    if kind != "donut":
        for sp in ("top", "right", "left"):
            ax.spines[sp].set_visible(False)
        ax.spines["bottom"].set_color(grid_col)
        ax.spines["bottom"].set_linewidth(0.9)
        ax.tick_params(axis="both", length=0, pad=5, labelsize=7.1, colors=muted)

    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=dpi, bbox_inches="tight", facecolor=pal["surface"], pad_inches=0.06)
    plt.close(fig)
    return buf.getvalue()

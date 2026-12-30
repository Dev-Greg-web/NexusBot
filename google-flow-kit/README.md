# Google Flow Kit

Turn your Google AI Pro or Ultra subscription into a headless local API and MCP connector for Claude Code and T3 Code.

Generate `$0` Nano Banana 3 images (up to 4 in parallel) and `1080p` Omni Flash video clips straight from your terminal or AI agent — without clicking around tabs or stealing your screen.

## What you need

- A Google account signed in to [flow.google.com](https://flow.google.com/) (Google AI Pro or Ultra plan).
- Claude Code or T3 Code (or just a terminal — works standalone too).
- Brave Browser or Google Chrome installed.
- Python 3.10+ (3.12 recommended) and `uv` (free, installs `browser-harness`).
- Tested on macOS (Apple Silicon). Windows off-screen mode is included in `flowchrome.py` but less tested.

## Install in 4 steps

1. Unzip the `google-flow-kit` folder.
2. Open the folder in Claude Code or T3 Code.
3. Type `set me up` (or follow `SETUP.md` / `GUIDE.pdf` manually).
4. Run one one-time sign-in (`python3 tools/flow.py signin`), then close that sign-in window.

## Quick commands

```bash
# Check setup, browser, and guard status
python3 tools/flow.py check

# One-time Google Flow sign-in (opens a normal window, sign in, close it)
python3 tools/flow.py signin

# Generate one $0 Nano Banana 3 image (9:16, 1K)
python3 tools/flow.py image out/test.png --prompt-file example/prompt.txt --aspect 9:16 --resolution 1K

# Generate up to 4 stills in parallel in one hidden tab
python3 tools/flow.py images example/batch.json

# Generate an Omni Flash video clip (uses Flow plan credits, downloads 1080p)
python3 tools/flow.py omni out/clip.mp4 --prompt-file clip.txt --image out/test.png --duration 8 --aspect 9:16

# Recover a clip if the download crashed (never billed twice)
python3 tools/flow.py omni out/clip.mp4 --recover

# Check credits or anti-flag guard
python3 tools/flow.py credits
python3 tools/flow.py guard status
```

## Key capabilities

- **Invisible on Mac**: runs in a dedicated isolated headless Brave/Chrome profile (`~/.google-flow-kit/FlowChrome`) with `0` windows, `0` extensions, sync off, muted audio, and `navigator.webdriver === false`. Never touches your personal Chrome.
- **Warm browser reuse**: stays warm for `240s` between jobs so back-to-back steps don't restart the browser, then auto-closes when idle.
- **Human-like input**: curved cubic-Bezier mouse paths, hover + click-hold timing, off-centre aiming, scroll-into-view for off-screen buttons, and phrase-chunked prompt typing with punctuation pauses.
- **Anti-flag guard (`tools/flowguard.py`)**: randomized gaps (`8s + 0-6s`), `18-45s` breather every 12 submissions, rolling hourly (`30/hr`) and daily (`100/day`) caps, auto-pause on Google flags (`30m` first / `12h` second) or limits (`2h`), and refused-prompt memory.
- **4x parallel stills**: submits up to 4 stills side by side with deterministic grid-order + prompt-label matching (`tools/flow_map.py`) and content-hashed reference uploads (no duplicate uploads).
- **Zero double-billing (`--recover`)**: writes a `.task` checkpoint with pre-submit tile IDs before clicking Generate; `--recover` pulls the exact tile for free if anything drops mid-download.
- **Native MCP server**: `.mcp.json` + `tools/mcp_server.py` plug directly into Claude Code and T3 Code as a tool connector.

## Honest limits

- Google's terms prohibit automated use of web apps. Human-like input and rolling caps lower the chance of an "unusual activity" flag, but nothing guarantees zero flags — keep volumes sensible and respect guard pauses.
- Never add captcha-solving services, stealth extensions, or proxies; this kit intentionally uses none of them.
- If Flow ever pushes back on headless mode, run with `ADSTUDIO_FLOW_HEADLESS=0` (or set `"mac_headless": false` in `config.json`) to use a normal visible window.
- Google periodically updates Flow's web UI (like the Dec 2026 Quick Flows homepage and Flow Agent toggle — both handled here). If Flow moves a button again, check `tools/flow_bh.py`.

Free from @ladprofit. Share `ladprofit.com`, not the files.

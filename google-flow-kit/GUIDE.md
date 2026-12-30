# Google Flow Kit: Hidden Browser API for Claude Code & T3 Code
by @ladprofit

## 1. What this kit does

Google Flow gives you unlimited `$0` Nano Banana 3 image generations and native `1080p` Omni Flash video clips inside your Google AI Pro or Ultra plan — but Google doesn't offer an API for your subscription.

This kit turns your own signed-in Google Flow account into a local CLI and MCP connector that Claude Code, T3 Code, or any script can call directly.

- **Runs completely invisible on Mac**: launches an isolated headless Brave or Chrome profile (`~/.google-flow-kit/FlowChrome`) with `0` windows, `0` extensions, sync off, muted audio, and `navigator.webdriver === false`. Never touches your personal Chrome.
- **Generates `$0` stills (1x or 4x parallel)**: drives `Nano Banana 3`, `2.1`, or `2 Lite` in `9:16`, `16:9`, `1:1`, `4:3`, or `3:4`, downloading `1K Original` or `2K Upscaled`. Verifies `0 credits` in the UI before clicking Generate.
- **Generates `1080p` Omni Flash video clips**: supports Frames mode (start frame + optional end frame) and Ingredients mode (multiple references), automatically grabbing Flow's `1080p` download and logging before/after credit balances.
- **Human-like input**: curved cubic-Bezier pointer movement, hover pauses, realistic click holds, off-centre aiming inside buttons, automatic scroll-into-view, and phrase-chunked prompt typing with punctuation pauses.
- **Anti-flag guard**: irregular gaps (`8s + 0-6s`), `18-45s` breathers every 12 submissions, rolling hourly (`30/hr`) and daily (`100/day`) caps, automatic cooldown pauses on flags or limits, and refused-prompt memory.
- **Zero double-billing (`--recover`)**: writes a `.task` checkpoint with pre-submit tile IDs before clicking Generate. If a download drops or crashes, `--recover` pulls the exact tile for free.
- **Warm browser reuse**: keeps the headless browser warm for `240s` after each job so back-to-back steps skip cold starts, then auto-closes when idle (plus a 20-minute safety reaper).

## 2. What you need

| Requirement | Details |
| --- | --- |
| Google account | Signed in to `flow.google.com` on a Google AI Pro or Ultra plan |
| Browser | Brave Browser (recommended on Mac) or Google Chrome |
| Python | Python 3.10+ (3.12 recommended) |
| `browser-harness` | Installed via `uv tool install --python 3.12 browser-use` (free) |
| AI Agent (optional) | Claude Code or T3 Code (works standalone from terminal too) |

Tested thoroughly on macOS (Apple Silicon). Windows off-screen window support is built into `tools/flowchrome.py` but less tested.

## 3. Setup in 5 minutes

### Option A: Let Claude Code or T3 Code do it

1. Unzip `google-flow-kit`.
2. Open the folder in Claude Code or T3 Code.
3. Type `set me up`.

Claude reads `SETUP.md` and walks you through each check one step at a time.

### Option B: Manual terminal setup

1. **Install `uv`** (skip if `which uv` already works):
   ```bash
   curl -LsSf https://astral.sh/uv/install.sh | sh
   ```
2. **Install `browser-use` (includes `browser-harness`)**:
   ```bash
   uv tool install --python 3.12 browser-use
   ```
3. **Install Pillow** (optional, converts Flow's `.jpg` downloads when you ask for `.png`):
   ```bash
   python3 -m pip install pillow
   ```
4. **Run the pre-flight check**:
   ```bash
   python3 tools/flow.py check
   ```
5. **One-time Google Flow sign-in**:
   ```bash
   python3 tools/flow.py signin
   ```
   A dedicated browser window opens (without remote debugging, because Google blocks sign-in inside debuggable browsers). Sign in to your Google account, wait until `flow.google.com` finishes loading, then close that window completely.
6. **Verify with a free `$0` test still**:
   ```bash
   python3 tools/flow.py image out/test_still.png --prompt-file example/prompt.txt --model "Nano Banana 3" --aspect 9:16 --resolution 1K
   ```
   After ~50 seconds you should see `ok out/test_still.png (1K Original size (1K), ..., 0 credits)`.

## 4. Connecting to Claude Code & T3 Code (MCP)

The kit includes a zero-dependency stdio MCP server (`tools/mcp_server.py`) and `.mcp.json`.

### Exposed MCP tools

| Tool | What it does |
| --- | --- |
| `flow_check_session` | Checks `browser-harness`, isolated browser, sign-in status, and guard |
| `flow_credits` | Reads both plan Flow credits (+ reset date) and backup AI credits |
| `flow_guard_status` | Shows hourly/daily counts, active pauses, and recent log |
| `flow_generate_image` | Generates a `$0` Nano Banana 3 still (1K or 2K) with optional reference images |
| `flow_generate_images_batch` | Generates up to 4 `$0` stills in parallel in one hidden tab |
| `flow_generate_video` | Generates an Omni Flash clip (Frames or Ingredients mode, `1080p`, `--recover`) |

### Claude Code

Open the `google-flow-kit` folder in Claude Code. It detects `.mcp.json` automatically and asks you to approve the `google-flow` MCP server. You can also invoke the built-in `/flow` skill.

### T3 Code

Add a stdio MCP server in T3 Code pointing to:
- **Name**: `google-flow`
- **Command**: `python3`
- **Args**: `["/full/path/to/google-flow-kit/tools/mcp_server.py"]`

Now you can ask your agent in plain English: `"Generate 4 product stills with Nano Banana 3 on Google Flow, 9:16, 4x parallel"` and it calls the connector directly.

## 5. Generating `$0` stills (single & 4x parallel)

### Single still

```bash
python3 tools/flow.py image out/hero.png \
  --prompt-file example/prompt.txt \
  --model "Nano Banana 3" \
  --aspect 9:16 \
  --resolution 1K
```

- Attach reference images with repeatable `--image ref1.png --image ref2.png`. Uploads are content-hashed (`<stem>_<hash>.<ext>`) so unchanged reference sheets are reused inside the same Flow project instead of uploaded twice.
- Use `--resolution 2K` when you want Flow's free 2K upscale (~16 seconds extra).
- Every still runs a pre-submit check (`fx_image_free_check`) that aborts if Flow's UI displays anything other than `0 credits`.

### 4x parallel batching

Put your jobs in a JSON file (`example/batch.json`):

```json
{
  "parallel": 4,
  "jobs": [
    {
      "out": "out/still_01.png",
      "prompt_file": "prompts/s1.txt",
      "images": ["refs/product.png"],
      "aspect": "9:16",
      "resolution": "1K",
      "model": "Nano Banana 3"
    },
    {
      "out": "out/still_02.png",
      "prompt_file": "prompts/s2.txt",
      "images": ["refs/product.png"],
      "aspect": "9:16",
      "resolution": "1K",
      "model": "Nano Banana 3"
    }
  ]
}
```

Run it:
```bash
python3 tools/flow.py images example/batch.json
```

How tile matching stays exact (`tools/flow_map.py`):
- Flow inserts each new submit at the top of the project grid, labelled with its prompt while generating, and preserves submit order even if a later still finishes first.
- Every submit waits until its tile appears in the exact expected position with a matching prompt label before submitting the next one.
- If anything looks unexpected on the grid, the batch stops assigning immediately so images are never mixed up.

## 6. Generating `1080p` Omni Flash video clips

Omni video clips use your Google Flow plan credits (plus backup AI credits once monthly/daily Flow credits hit 0).

| Mode | Command flags | Use when |
| --- | --- | --- |
| Frames (start frame) | `--image start.png` | Animating a locked first frame |
| Frames (start + end) | `--image start.png --end-image end.png` | Controlled transitions or camera moves |
| Ingredients | `--ingredients --image a.png --image b.png` | Consistent character + product across scenes |

Example:
```bash
python3 tools/flow.py omni out/clip_01.mp4 \
  --prompt-file prompts/clip_01.txt \
  --image out/still_01.png \
  --duration 8 \
  --aspect 9:16
```

- Downloads Flow's native **1080p** upscale automatically (falls back to 720p if 1080p is unavailable).
- Reads Flow credits + backup AI credits before and after every clip and logs exact spend in `spend.jsonl` and `<out>.flow.json`.

## 7. Crash recovery (never pay twice)

Right before clicking Generate on a paid clip, the driver writes `<out>.task` containing every tile ID currently in the Flow project.

If your Wi-Fi drops, Chrome crashes, or a download times out:
1. `<out>.task` stays on disk and blocks any accidental duplicate submission.
2. Run:
   ```bash
   python3 tools/flow.py omni out/clip_01.mp4 --recover
   ```
3. The driver inspects the Flow project, finds the **one** new video tile that wasn't there before submit and doesn't belong to any other output, and downloads it for free.

## 8. Human-like input & anti-flag guard

All tuning lives in `config.json` under `flow.human` and `flow.guard`.

### Human-like input (`flow.human`)

| Setting | Default | What it controls |
| --- | --- | --- |
| `enabled` | `true` | Turn off (`false`) for instant CDP clicks/typing |
| `mouse_steps` | `[12, 24]` | Intermediate points along curved cubic-Bezier paths |
| `hover_s` | `[0.12, 0.30]` | Rest on target before mouse press |
| `click_hold_s` | `[0.045, 0.11]` | Button hold time before release |
| `type_chunk_s` | `[0.045, 0.14]` | Pause between 1-3 word phrase chunks |
| `type_punct_s` | `[0.12, 0.30]` | Longer pause after `. , ; : ? !` |
| `page_settle_s` | `[0.7, 1.8]` | Brief pause after a project page loads |

### Anti-flag guard (`flow.guard`)

| Setting | Default | What it does |
| --- | --- | --- |
| `per_hour` / `per_day` | `30` / `100` | Rolling submission caps across all projects on your Mac |
| `min_gap_s` + `gap_jitter_s` | `8` + `6` | Random `8-14s` spacing between generations |
| `break_every` / `break_s` | `12` / `[18, 45]` | Automatic 18-45s breather every 12 submits |
| `first_pause_min` / `second_pause_h` | `30` / `12` | Auto-pause on `"unusual activity"` flags |
| `limit_pause_h` | `2` | Auto-pause on Flow usage-limit messages |

Inspect or manage the guard anytime:
```bash
python3 tools/flow.py guard status
python3 tools/flow.py guard log 20
python3 tools/flow.py resume   # manually clear a pause (your call)
```

## 9. Troubleshooting & honest limits

- **Browser says `NOT signed in`**: run `python3 tools/flow.py stop`, then `python3 tools/flow.py signin`, sign in to `flow.google.com`, and close the window.
- **Repeated `"unusual activity"` flags**: stop the headless browser (`python3 tools/flow.py stop`) and test with a normal visible window once:
  ```bash
  ADSTUDIO_FLOW_HEADLESS=0 python3 tools/flow.py image out/test.png --prompt-file example/prompt.txt
  ```
  You can also set `"mac_headless": false` in `config.json`. A real window carries your Mac's full GPU fingerprint.
- **Policy refusal on a prompt**: Flow refuses certain set descriptions (such as "TV studio / broadcast / news desk") as reputational risk. Reword to "podcast room" or "desk setup" — the kit remembers refused prompts (`*.flow_refused`) so unchanged wording is never re-sent.
- **Google UI changes**: Flow occasionally updates its layout (for example, the Dec 2026 Quick Flows homepage and Flow Agent side panel — both handled automatically in `tools/flow_bh.py`). Because the driver reads accessibility names instead of CSS classes, most minor redraws keep working; if a major layout change lands, update the control name in `tools/flow_bh.py`.
- **Terms of service**: Google's terms prohibit automated use of web apps. No pacing or human-like input makes automation officially permitted or 100% immune to flags — keep volumes human-sized and use it only on your own account.

Free from @ladprofit. Share `ladprofit.com`, not the files.

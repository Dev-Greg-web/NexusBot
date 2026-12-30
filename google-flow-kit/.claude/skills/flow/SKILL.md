---
name: "flow"
description: "Generate $0 Nano Banana 3 stills (single or 4x parallel) and 1080p Omni Flash video clips through the user's own signed-in Google Flow account using the headless browser connector. Use whenever the user asks to generate images or videos with Google Flow, check Flow credits, batch stills, or recover a Flow clip."
---

# Google Flow Connector Skill

## Before generating
1. Check `python3 tools/flow.py check` (or call `flow_check_session`) if this is the first Flow job of the session.
2. If not signed in yet, walk the user through `SETUP.md` (`python3 tools/flow.py signin`).
3. Keep prompts concrete, clear, and free of Google Flow policy triggers (avoid wording like "TV broadcast / news studio" which triggers reputational-risk refusals; use "studio desk" or "podcast room" instead).

## Generating `$0` stills (Nano Banana 3)
- **Single still**:
  ```bash
  python3 tools/flow.py image out/still.png --prompt-file prompt.txt --model "Nano Banana 3" --aspect 9:16 --resolution 1K
  ```
  Attach reference images with repeatable `--image ref1.png --image ref2.png`.
  Use `--resolution 2K` when higher detail is needed (Flow 2K upscale, ~16s extra, still 0 credits).
- **2 to 4 stills at once (faster)**:
  Write a batch JSON (`{"parallel": 4, "jobs": [...]}`) and run:
  ```bash
  python3 tools/flow.py images jobs/batch.json
  ```
  All references upload once (content-hashed), up to 4 stills generate side by side, and each tile is matched deterministically before downloading.

## Generating Omni Flash video clips (paid Flow credits)
1. **Quote first and wait for `go`**: tell the user the model, clip count, duration, aspect ratio, and approximate Flow credit cost before running.
2. Run:
   ```bash
   python3 tools/flow.py omni out/clip.mp4 --prompt-file prompt.txt --image start.png [--end-image end.png] --duration 8 --aspect 9:16
   ```
   For Ingredients mode (multi-reference characters/products instead of start frame), add `--ingredients` and pass repeatable `--image` flags.
3. Flow downloads the native **1080p** upscale when available (falls back to 720p).
4. **If a download fails after submit**: do NOT re-submit. Run `--recover` to pull the exact generated tile for free:
   ```bash
   python3 tools/flow.py omni out/clip.mp4 --recover
   ```

## Guardrails & pacing
- Human-like curved mouse paths, chunked typing, randomized gaps (`8s + 0-6s`), and 12-job breathers (`18-45s`) are enabled by default in `config.json`.
- If Flow flags `"unusual activity"`, `flowguard.py` pauses automatically (`30m` first flag, `12h` second flag in 24h). Do not bypass it; tell the user when the pause ends.
- If headless mode ever triggers repeated flags, test a visible window once with `ADSTUDIO_FLOW_HEADLESS=0 python3 tools/flow.py ...`.

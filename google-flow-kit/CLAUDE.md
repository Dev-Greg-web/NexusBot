# Google Flow Kit: instructions for Claude / T3 Code

This folder turns the user's own signed-in Google Flow plan into a headless local CLI and MCP connector.
Read `.claude/skills/flow/SKILL.md` before running generations.

**New user, or they type "set me up":** read `SETUP.md` and walk them through it one step at a time.
`README.md` and `GUIDE.pdf` are the user's own reference.

## Standing rules

1. **Stills are `$0` (0 Flow credits)**: Nano Banana 3 / 2.1 / 2 Lite stills cost 0 credits on Google AI Pro/Ultra. The driver verifies `0 credits` in the UI before submitting and aborts if a sticky setting would charge credits.
2. **Always confirm before paid video clips**: Omni Flash video clips spend Flow plan credits (4/6/8/10s = 7/10/12/15 credits on 1.1 Flash, or 3 credits/s on 1.2 Flash). Always state the model, count, duration, aspect ratio, and credit cost and wait for the user's `go` before running `omni` or `flow_generate_video`.
3. **Never double-charge a clip**: if an Omni job fails after submission, a `<out>.task` file stays on disk. Run with `--recover` (`recover=true`) to download the finished clip for free — never delete `.task` blindly or submit a duplicate.
4. **Respect the anti-flag guard**: if `tools/flowguard.py` pauses Flow after a flag or usage limit, report the reason and wait time to the user. Never disable the guard or run `resume` unless the user explicitly asks.
5. **Never ask for passwords or cookies**: sign-in happens locally in the user's own browser window via `python3 tools/flow.py signin`.

## Quick tool map

| Task | Command (or MCP tool) |
|---|---|
| Check setup & session | `python3 tools/flow.py check` / `flow_check_session` |
| One-time sign-in | `python3 tools/flow.py signin` |
| Check Flow + backup AI credits | `python3 tools/flow.py credits` / `flow_credits` |
| Generate 1 `$0` still | `python3 tools/flow.py image out/a.png --prompt-file p.txt` / `flow_generate_image` |
| Generate up to 4 `$0` stills in parallel | `python3 tools/flow.py images batch.json` / `flow_generate_images_batch` |
| Generate Omni video clip (paid credits) | `python3 tools/flow.py omni out/c.mp4 --prompt-file p.txt --image start.png` / `flow_generate_video` |
| Recover unfinished clip (free) | `python3 tools/flow.py omni out/c.mp4 --recover` |
| Check guard / recent log | `python3 tools/flow.py guard status` / `flow_guard_status` |
| Stop background browser | `python3 tools/flow.py stop` |

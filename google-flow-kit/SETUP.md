# Setup guide for Claude / T3 Code

Walk the person through setup when they type `set me up`.
Go one step at a time. Keep replies short and plain.
Never ask for their Google password, cookies, or tokens in chat.

## Step 1: Run the check

Run:
```bash
python3 tools/flow.py check
```
If it ends with `READY`, skip straight to Step 6.

## Step 2: Install `uv` and `browser-harness`

If `browser-harness` is missing:

1. Check if `uv` is installed (`which uv`). If not:
   - Mac: `curl -LsSf https://astral.sh/uv/install.sh | sh`
   - Windows (PowerShell): `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"`
2. Install `browser-use` (which provides `browser-harness`):
   ```bash
   uv tool install --python 3.12 browser-use
   ```
3. Confirm `browser-harness` is on PATH (`which browser-harness` or `~/.local/bin/browser-harness`).

## Step 3: Optional Pillow install

If they want `.png` outputs converted automatically from Flow's `.jpg` downloads, install Pillow if missing:
```bash
python3 -m pip install pillow
```

## Step 4: One-time Google Flow sign-in

Google blocks sign-in inside a remote-debugging browser, so the first sign-in happens once in a normal window using the kit's isolated profile (`~/.google-flow-kit/FlowChrome`):

1. Run:
   ```bash
   python3 tools/flow.py signin
   ```
2. Tell the user:
   - A separate browser window opened.
   - Sign in to your Google account (the one with your Google AI Pro or Ultra plan).
   - Wait until `flow.google.com` finishes loading, then close that window completely.
3. Wait for the user to confirm they closed the sign-in window.

## Step 5: Verify sign-in & run a `$0` test still

1. Run `python3 tools/flow.py check` — it should say `READY`.
2. Run one free (`0 credits`) test still:
   ```bash
   python3 tools/flow.py image out/test_still.png --prompt-file example/prompt.txt --model "Nano Banana 3" --aspect 9:16 --resolution 1K
   ```
3. Show the user the finished image (`out/test_still.png`) and confirm `0 credits` spent.

## Step 6: Connect as an MCP tool (optional)

This folder already includes `.mcp.json` pointing to `tools/mcp_server.py`.
- **Claude Code**: restart Claude Code in this folder and approve the `google-flow` MCP server when prompted.
- **T3 Code**: add `python3 /full/path/to/google-flow-kit/tools/mcp_server.py` as a stdio MCP server named `google-flow` (or open this folder directly).

Tell them they're ready and show `/flow` or the CLI commands.

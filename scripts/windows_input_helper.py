"""Win32 SendInput helper for continuous game/3D/canvas input primitives.

Uses only Python standard library (`ctypes`, `json`, `select`, `signal`, `sys`, `time`).
Always releases held keys/buttons inside `finally` blocks so nothing stays stuck.
"""
import ctypes
from ctypes import wintypes
import json
import signal
import sys
import time

INPUT_MOUSE = 0
INPUT_KEYBOARD = 1

KEYEVENTF_EXTENDEDKEY = 0x0001
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_SCANCODE = 0x0008

MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_MIDDLEDOWN = 0x0020
MOUSEEVENTF_MIDDLEUP = 0x0040

ULONG_PTR = ctypes.c_uint64 if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_uint32


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [
        ("uMsg", wintypes.DWORD),
        ("wParamL", wintypes.WORD),
        ("wParamH", wintypes.WORD),
    ]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT), ("hi", HARDWAREINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", _INPUT_UNION)]


# DirectX/Win32 hardware scancodes (Set 1)
SCANCODES = {
    "esc": (0x01, False), "escape": (0x01, False),
    "1": (0x02, False), "2": (0x03, False), "3": (0x04, False), "4": (0x05, False), "5": (0x06, False),
    "6": (0x07, False), "7": (0x08, False), "8": (0x09, False), "9": (0x0A, False), "0": (0x0B, False),
    "tab": (0x0F, False),
    "q": (0x10, False), "w": (0x11, False), "e": (0x12, False), "r": (0x13, False), "t": (0x14, False),
    "y": (0x15, False), "u": (0x16, False), "i": (0x17, False), "o": (0x18, False), "p": (0x19, False),
    "enter": (0x1C, False), "ctrl": (0x1D, False), "lctrl": (0x1D, False),
    "a": (0x1E, False), "s": (0x1F, False), "d": (0x20, False), "f": (0x21, False), "g": (0x22, False),
    "h": (0x23, False), "j": (0x24, False), "k": (0x25, False), "l": (0x26, False),
    "shift": (0x2A, False), "lshift": (0x2A, False), "rshift": (0x36, False),
    "z": (0x2C, False), "x": (0x2D, False), "c": (0x2E, False), "v": (0x2F, False),
    "b": (0x30, False), "n": (0x31, False), "m": (0x32, False),
    "alt": (0x38, False), "lalt": (0x38, False), "space": (0x39, False), " ": (0x39, False),
    "up": (0x48, True), "down": (0x50, True), "left": (0x4B, True), "right": (0x4D, True),
    "home": (0x47, True), "end": (0x4F, True), "pageup": (0x49, True), "pagedown": (0x51, True),
    "insert": (0x52, True), "delete": (0x53, True),
}

_STOP = False


def _handle_stop(_sig, _frame):
    global _STOP
    _STOP = True


def _send_input(inp: INPUT) -> None:
    if sys.platform == "win32":
        ctypes.windll.user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def _key_event(scan: int, extended: bool, key_up: bool) -> None:
    flags = KEYEVENTF_SCANCODE
    if extended:
        flags |= KEYEVENTF_EXTENDEDKEY
    if key_up:
        flags |= KEYEVENTF_KEYUP
    inp = INPUT(type=INPUT_MOUSE)
    inp.type = INPUT_KEYBOARD
    inp.u.ki = KEYBDINPUT(wVk=0, wScan=scan, dwFlags=flags, time=0, dwExtraInfo=0)
    _send_input(inp)


def _mouse_event(dx: int, dy: int, flags: int) -> None:
    inp = INPUT(type=INPUT_MOUSE)
    inp.u.mi = MOUSEINPUT(dx=dx, dy=dy, mouseData=0, dwFlags=flags, time=0, dwExtraInfo=0)
    _send_input(inp)


def _set_cursor(x: int, y: int) -> None:
    if sys.platform == "win32":
        ctypes.windll.user32.SetCursorPos(int(x), int(y))


def _clamp(val: int, lo: int, hi: int) -> int:
    return max(lo, min(hi, int(val)))


def do_key_hold(cmd: dict) -> dict:
    key = str(cmd.get("key", "")).strip().lower()
    if key not in SCANCODES:
        return {"ok": False, "error": f"Unsupported key: {key}"}
    duration_ms = _clamp(cmd.get("duration_ms", 500), 50, 10000)
    scan, extended = SCANCODES[key]
    _key_event(scan, extended, False)
    started = time.monotonic()
    aborted = False
    try:
        while (time.monotonic() - started) * 1000.0 < duration_ms:
            if _STOP:
                aborted = True
                break
            time.sleep(0.05)
    finally:
        _key_event(scan, extended, True)
    elapsed = int((time.monotonic() - started) * 1000.0)
    return {"ok": not aborted, "verified": not aborted, "key": key, "heldMs": elapsed, "released": True, "aborted": aborted}


def do_mouse_move_relative(cmd: dict) -> dict:
    dx = _clamp(cmd.get("dx", 0), -4000, 4000)
    dy = _clamp(cmd.get("dy", 0), -4000, 4000)
    steps = _clamp(cmd.get("steps", 12), 1, 120)
    duration_ms = _clamp(cmd.get("duration_ms", 240), 10, 10000)
    step_sleep = (duration_ms / 1000.0) / steps
    sent_x = 0
    sent_y = 0
    aborted = False
    for i in range(1, steps + 1):
        if _STOP:
            aborted = True
            break
        target_x = round(dx * i / steps)
        target_y = round(dy * i / steps)
        step_dx = target_x - sent_x
        step_dy = target_y - sent_y
        if step_dx or step_dy:
            _mouse_event(step_dx, step_dy, MOUSEEVENTF_MOVE)
            sent_x = target_x
            sent_y = target_y
        time.sleep(step_sleep)
    return {"ok": not aborted, "verified": not aborted, "dx": sent_x, "dy": sent_y, "steps": steps, "aborted": aborted}


def do_mouse_drag(cmd: dict) -> dict:
    from_x = int(cmd.get("from_x", 0))
    from_y = int(cmd.get("from_y", 0))
    to_x = int(cmd.get("to_x", 0))
    to_y = int(cmd.get("to_y", 0))
    steps = _clamp(cmd.get("steps", 12), 1, 120)
    duration_ms = _clamp(cmd.get("duration_ms", 350), 20, 10000)
    button = str(cmd.get("button", "left")).lower()
    down_flag, up_flag = {
        "left": (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
        "right": (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle": (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
    }.get(button, (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP))
    step_sleep = (duration_ms / 1000.0) / steps
    aborted = False
    _set_cursor(from_x, from_y)
    time.sleep(0.03)
    _mouse_event(0, 0, down_flag)
    try:
        for i in range(1, steps + 1):
            if _STOP:
                aborted = True
                break
            cx = round(from_x + (to_x - from_x) * i / steps)
            cy = round(from_y + (to_y - from_y) * i / steps)
            _set_cursor(cx, cy)
            time.sleep(step_sleep)
    finally:
        _mouse_event(0, 0, up_flag)
    return {"ok": not aborted, "verified": not aborted, "button": button, "from": [from_x, from_y], "to": [to_x, to_y], "released": True, "aborted": aborted}


def main() -> int:
    signal.signal(signal.SIGTERM, _handle_stop)
    signal.signal(signal.SIGINT, _handle_stop)
    try:
        raw = sys.argv[1] if len(sys.argv) > 1 else sys.stdin.read()
        cmd = json.loads(raw)
        action = str(cmd.get("action", "")).strip()
        if action == "key_hold":
            res = do_key_hold(cmd)
        elif action == "mouse_move_relative":
            res = do_mouse_move_relative(cmd)
        elif action == "mouse_drag":
            res = do_mouse_drag(cmd)
        else:
            res = {"ok": False, "error": f"Unknown action: {action}"}
    except Exception as exc:
        res = {"ok": False, "error": str(exc)}
    sys.stdout.write(json.dumps(res) + "\n")
    sys.stdout.flush()
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())

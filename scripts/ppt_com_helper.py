"""Serialized, ownership-safe PowerPoint COM session helper.

Prevents PID-diff races across parallel calls and guarantees we NEVER close
(`app.Quit()`) or force-terminate a pre-existing user PowerPoint instance or a
PowerPoint instance that still has other presentations open.
"""
import contextlib
import ctypes
from ctypes import wintypes
import gc
import os
import subprocess
import tempfile
import time
from typing import Any, Callable, Dict, Optional, Set, Tuple

WAIT_OBJECT_0 = 0x00000000
WAIT_ABANDONED = 0x00000080
MUTEX_NAME = "Local\\NexusPowerPointComLock"


def list_powerpnt_pids() -> Set[int]:
    if os.name != "nt":
        return set()
    try:
        out = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
             "Get-Process POWERPNT -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id"],
            encoding="utf8",
            timeout=5,
        )
        return {int(line.strip()) for line in out.splitlines() if line.strip().isdigit()}
    except Exception:
        return set()


def is_pid_alive(pid: Optional[int], list_pids_fn: Optional[Callable[[], Set[int]]] = None) -> bool:
    if not pid or pid <= 0 or os.name != "nt":
        return False
    if list_pids_fn is not None:
        return pid in list_pids_fn()
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    STILL_ACTIVE = 259
    handle = ctypes.windll.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not handle:
        return False
    try:
        exit_code = ctypes.c_ulong(0)
        ok = ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code))
        return bool(ok) and exit_code.value == STILL_ACTIVE
    finally:
        ctypes.windll.kernel32.CloseHandle(handle)


def get_hwnd_pid(app: Any) -> Optional[int]:
    if os.name != "nt" or app is None:
        return None
    try:
        hwnd = int(app.HWND)
        if not hwnd:
            return None
        pid = ctypes.c_ulong(0)
        ctypes.windll.user32.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(pid))
        return int(pid.value) if pid.value > 0 else None
    except Exception:
        return None


@contextlib.contextmanager
def powerpoint_com_mutex(timeout_ms: int = 90_000):
    """Cross-process mutex serializing PowerPoint COM operations."""
    if os.name == "nt":
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
        kernel32.CreateMutexW.restype = wintypes.HANDLE
        kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel32.WaitForSingleObject.restype = wintypes.DWORD
        kernel32.ReleaseMutex.argtypes = [wintypes.HANDLE]
        kernel32.ReleaseMutex.restype = wintypes.BOOL
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL

        handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
        if not handle:
            raise RuntimeError(f"Failed to create PowerPoint COM mutex (err={ctypes.get_last_error()}).")
        acquired = False
        try:
            res = kernel32.WaitForSingleObject(handle, int(timeout_ms))
            if res not in (WAIT_OBJECT_0, WAIT_ABANDONED):
                raise TimeoutError(f"Timed out waiting for PowerPoint COM lock after {timeout_ms}ms (res=0x{res:x}, err={ctypes.get_last_error()}).")
            acquired = True
            yield
        finally:
            if acquired:
                try:
                    kernel32.ReleaseMutex(handle)
                except Exception:
                    pass
            try:
                kernel32.CloseHandle(handle)
            except Exception:
                pass
        return

    # Non-Windows fallback lock file
    lock_path = os.path.join(tempfile.gettempdir(), "nexus-powerpoint-com.lock")
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    fd = None
    while fd is None:
        try:
            fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            if time.monotonic() > deadline:
                raise TimeoutError(f"Timed out waiting for PowerPoint COM lock after {timeout_ms}ms.")
            time.sleep(0.05)
    try:
        yield
    finally:
        try:
            os.close(fd)
        except Exception:
            pass
        try:
            os.remove(lock_path)
        except Exception:
            pass


def open_powerpoint_session(
    *,
    dispatch_fn: Optional[Callable[[], Any]] = None,
    list_pids_fn: Callable[[], Set[int]] = list_powerpnt_pids,
    get_hwnd_pid_fn: Callable[[Any], Optional[int]] = get_hwnd_pid,
    co_init: Optional[Callable[[], None]] = None,
) -> Dict[str, Any]:
    if co_init is not None:
        co_init()
    elif os.name == "nt":
        import pythoncom
        pythoncom.CoInitialize()

    before_pids = set(list_pids_fn())
    if dispatch_fn is not None:
        app = dispatch_fn()
    else:
        import win32com.client
        app = win32com.client.DispatchEx("PowerPoint.Application")

    com_pid = get_hwnd_pid_fn(app)
    if com_pid is None:
        time.sleep(0.2)
        after_pids = set(list_pids_fn())
        new_pids = sorted(after_pids - before_pids)
        if len(new_pids) == 1:
            com_pid = new_pids[0]

    created_by_us = bool(com_pid is not None and com_pid not in before_pids)
    return {
        "app": app,
        "com_pid": com_pid,
        "before_pids": before_pids,
        "created_by_us": created_by_us,
    }


def _force_kill_pid(pid: int) -> None:
    if os.name != "nt" or pid <= 0:
        return
    try:
        subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
             f"Stop-Process -Id {pid} -Force -ErrorAction SilentlyContinue"],
            timeout=5,
            check=False,
        )
    except Exception:
        pass


def close_powerpoint_session(
    session: Optional[Dict[str, Any]],
    pres: Any,
    *,
    force_kill_fn: Callable[[int], None] = _force_kill_pid,
    list_pids_fn: Callable[[], Set[int]] = list_powerpnt_pids,
    co_uninit: Optional[Callable[[], None]] = None,
) -> bool:
    app = session.get("app") if session else None
    com_pid = session.get("com_pid") if session else None
    created_by_us = bool(session.get("created_by_us")) if session else False
    before_pids = session.get("before_pids", set()) if session else set()

    try:
        if pres is not None:
            pres.Close()
    except Exception:
        pass

    should_quit = False
    if app is not None and created_by_us and (com_pid not in before_pids):
        try:
            open_count = int(app.Presentations.Count)
        except Exception:
            open_count = -1
        should_quit = open_count == 0

    if should_quit:
        try:
            app.Quit()
        except Exception:
            pass

    try:
        del pres
        del app
    except Exception:
        pass
    gc.collect()

    if co_uninit is not None:
        co_uninit()
    elif os.name == "nt":
        try:
            import pythoncom
            pythoncom.CoUninitialize()
        except Exception:
            pass

    if not created_by_us or com_pid is None or com_pid in before_pids:
        return True

    for _ in range(10):
        if not is_pid_alive(com_pid, list_pids_fn):
            return True
        time.sleep(0.15)

    if should_quit:
        force_kill_fn(com_pid)
        return not is_pid_alive(com_pid, list_pids_fn)
    return True

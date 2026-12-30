import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPTS_DIR = path.resolve(process.cwd(), 'scripts');

describe('AUDIT-023: PowerPoint COM ownership safety & mutex serialization', () => {
  it('never quits or force-kills a pre-existing user PowerPoint instance and serializes mutex', () => {
    const py = `
import json, os, sys, threading, time
sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})
import ppt_com_helper as h
h.MUTEX_NAME = f"Local\\\\NexusPowerPointComLockTest_{os.getpid()}"

class FakePresentations:
    def __init__(self, count): self.Count = count
class FakePres:
    def __init__(self, app): self.app = app; self.closed = False
    def Close(self): self.closed = True
class FakeApp:
    def __init__(self, count=0):
        self.Presentations = FakePresentations(count)
        self.quit_called = False
        self.HWND = 1234
    def Quit(self): self.quit_called = True

killed = []

# 1. Pre-existing PowerPoint PID (100 in before_pids) -> MUST NOT Quit or kill
app1 = FakeApp(count=0)
pres1 = FakePres(app1)
s1 = h.open_powerpoint_session(
    dispatch_fn=lambda: app1,
    list_pids_fn=lambda: {100},
    get_hwnd_pid_fn=lambda _a: 100,
    co_init=lambda: None,
)
assert s1["created_by_us"] is False
h.close_powerpoint_session(s1, pres1, force_kill_fn=lambda p: killed.append(p), list_pids_fn=lambda: {100}, co_uninit=lambda: None)
assert pres1.closed is True
assert app1.quit_called is False
assert killed == []

# 2. Newly created PowerPoint with 0 remaining decks -> MUST Close & Quit
app2 = FakeApp(count=0)
pres2 = FakePres(app2)
s2 = h.open_powerpoint_session(
    dispatch_fn=lambda: app2,
    list_pids_fn=lambda: {100},
    get_hwnd_pid_fn=lambda _a: 200,
    co_init=lambda: None,
)
assert s2["created_by_us"] is True
h.close_powerpoint_session(s2, pres2, force_kill_fn=lambda p: killed.append(p), list_pids_fn=lambda: set(), co_uninit=lambda: None)
assert pres2.closed is True
assert app2.quit_called is True
assert killed == []

# 3. Newly created PowerPoint where another deck is open -> MUST NOT Quit or kill
app3 = FakeApp(count=1)
pres3 = FakePres(app3)
s3 = h.open_powerpoint_session(
    dispatch_fn=lambda: app3,
    list_pids_fn=lambda: set(),
    get_hwnd_pid_fn=lambda _a: 300,
    co_init=lambda: None,
)
h.close_powerpoint_session(s3, pres3, force_kill_fn=lambda p: killed.append(p), list_pids_fn=lambda: {300}, co_uninit=lambda: None)
assert pres3.closed is True
assert app3.quit_called is False
assert killed == []

# 4. Mutex serializes concurrent callers
events = []
lock = threading.Lock()
def worker(name):
    with h.powerpoint_com_mutex(5000):
        with lock: events.append((name, "enter"))
        time.sleep(0.05)
        with lock: events.append((name, "exit"))
t1 = threading.Thread(target=worker, args=("A",))
t2 = threading.Thread(target=worker, args=("B",))
t1.start(); t2.start(); t1.join(); t2.join()
assert events[0][1] == "enter" and events[1] == (events[0][0], "exit"), events
assert events[2][1] == "enter" and events[3] == (events[2][0], "exit"), events

print(json.dumps({"ok": True}))
`;
    const out = execFileSync('python', ['-c', py], { encoding: 'utf8', windowsHide: true });
    expect(JSON.parse(out.trim())).toEqual({ ok: true });
  });
});

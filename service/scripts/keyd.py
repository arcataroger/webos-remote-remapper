#!/usr/bin/env python3
"""Remote Remapper key daemon: separate actions for a short press and a hold.

LG Input Hook can't tell a short press from a hold, so a button with a hold
action is bound to "ignore" in its keybinds.json, and this daemon does the
rest. It reads the hook's key log (every press and release is logged, bound or
not), times each press, and runs the button's short or hold action from
holds.json:

    { "<code>": { "short": <binding|null>, "long": <binding|null>, "ms": 500 } }

A binding is what LG Input Hook uses ({"action": "ignore" | "launch" |
"replace" | "exec", ...}); null means the button's own job, sent as a tap
(short) or as a held key (long, so LG's own hold action happens).

Keys are sent by writing input events into the "LGE RCU" input device: the TV
takes them as remote keys, any key code works, and they skip LG Input Hook (it
sits in LG's input service, before that device), so they can't loop back here.

Usage:  keyd.py            run the daemon (one instance; restarts are safe)
        keyd.py press CODE [HOLD_MS]   send one key (also used by actions)
"""
import fcntl, json, os, struct, subprocess, sys, time

DIR = '/home/root/.config/remapper'
HOLDS = DIR + '/holds.json'
FLAG = DIR + '/capturing'          # Remote Remapper is open: it owns the keys
LOCK = '/tmp/remoteremapper-keyd.lock'
LOG_DIR = '/tmp'
POLL = 0.02
LONG_HOLD_MS = 1000                # how long a "native hold" is held for
EV_SYN, EV_KEY = 0, 1


def log(*a):
    sys.stderr.write('keyd: ' + ' '.join(str(x) for x in a) + '\n')
    sys.stderr.flush()


# ---------- sending keys ----------

def rcu_device():
    """/dev/input/eventN of LG's "LGE RCU" device (its number can change)."""
    try:
        with open('/proc/bus/input/devices') as f:
            blocks = f.read().split('\n\n')
    except OSError:
        return None
    for b in blocks:
        if 'Name="LGE RCU"' in b:
            for line in b.splitlines():
                if line.startswith('H: Handlers='):
                    for h in line.split('=', 1)[1].split():
                        if h.startswith('event'):
                            return '/dev/input/' + h
    return None


def press(code, hold_ms=0):
    dev = rcu_device()
    if not dev:
        log('no LGE RCU device; cannot send', code)
        return
    fmt = 'llHHi' if struct.calcsize('l') == 4 else 'qqHHi'
    fd = os.open(dev, os.O_WRONLY)
    try:
        def ev(t, c, v):
            os.write(fd, struct.pack(fmt, 0, 0, t, c, v))
        ev(EV_KEY, code, 1); ev(EV_SYN, 0, 0)
        time.sleep(max(hold_ms, 40) / 1000.0)
        ev(EV_KEY, code, 0); ev(EV_SYN, 0, 0)
    finally:
        os.close(fd)


# ---------- actions ----------

def luna(uri, payload):
    subprocess.Popen(['luna-send', '-n', '1', uri, json.dumps(payload)],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def run(binding, code, slot):
    log(slot, code, json.dumps(binding))
    if binding is None:
        press(code, LONG_HOLD_MS if slot == 'long' else 0)
        return
    a = binding.get('action')
    if a == 'ignore':
        return
    if a == 'replace':
        press(int(binding.get('keycode', 0)))
    elif a == 'launch':
        p = {'id': binding.get('id')}
        if binding.get('params'):
            p['params'] = binding['params']
        luna('luna://com.webos.applicationManager/launch', p)
    elif a == 'exec':
        subprocess.Popen(['sh', '-c', binding.get('command', '')], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    else:
        log('unknown action', a)


# ---------- the key log ----------

class Tail:
    """Follows every LG Input Hook log in /tmp, from its end."""

    def __init__(self):
        self.files = {}
        self.rescan(at_end=True)

    def rescan(self, at_end=False):
        for name in os.listdir(LOG_DIR):
            if name.startswith('lginput-hook-') and name.endswith('.log'):
                p = os.path.join(LOG_DIR, name)
                if p not in self.files:
                    try:
                        self.files[p] = [os.path.getsize(p) if at_end else 0, b'']
                    except OSError:
                        pass

    def lines(self):
        out = []
        for p, st in self.files.items():
            try:
                size = os.path.getsize(p)
            except OSError:
                continue
            if size < st[0]:
                st[0], st[1] = 0, b''     # the log was cut short: start again
            if size == st[0]:
                continue
            with open(p, 'rb') as f:
                f.seek(st[0])
                data = st[1] + f.read(size - st[0])
            st[0] = size
            *full, st[1] = data.split(b'\n')
            out.extend(full)
        return out


def parse(line):
    # "[INFO] lginput_uinput_send_button called: keyid=75, state=1 uinput_code=1037"
    i = line.find(b'state=')
    j = line.find(b'uinput_code=')
    if i < 0 or j < 0:
        return None
    try:
        return int(line[i + 6:i + 7]), int(line[j + 12:].split()[0])
    except ValueError:
        return None


def load_holds():
    try:
        with open(HOLDS) as f:
            data = json.load(f)
        return {int(k): v for k, v in data.items()}
    except (OSError, ValueError):
        return {}


def daemon():
    lock = open(LOCK, 'w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log('already running')
        return
    lock.write(str(os.getpid()))
    lock.flush()

    tail = Tail()
    holds, holds_mtime = {}, None
    down = {}           # code -> (time pressed, hold already fired)
    last_scan = 0
    log('running, pid', os.getpid())
    while True:
        now = time.monotonic()
        if now - last_scan > 5:
            last_scan = now
            tail.rescan()
            try:
                m = os.path.getmtime(HOLDS)
            except OSError:
                m = None
            if m != holds_mtime:
                holds, holds_mtime = load_holds(), m
                log('holds:', sorted(holds))
            if not holds:
                log('no holds configured; exiting')
                return

        capturing = os.path.exists(FLAG)
        for line in tail.lines():
            ev = parse(line)
            if not ev:
                continue
            state, code = ev
            cfg = holds.get(code)
            if not cfg or capturing:
                continue
            if state == 1:
                down[code] = [now, False]
            elif state == 0 and code in down:
                pressed, fired = down.pop(code)
                if not fired:
                    run(cfg.get('short'), code, 'short')

        for code, st in list(down.items()):
            cfg = holds.get(code)
            if cfg and not st[1] and (now - st[0]) * 1000 >= int(cfg.get('ms', 500)):
                st[1] = True
                run(cfg.get('long'), code, 'long')
            elif not cfg or now - st[0] > 30:
                down.pop(code, None)  # config gone, or a release we never saw
        time.sleep(POLL)


if __name__ == '__main__':
    if len(sys.argv) >= 3 and sys.argv[1] == 'press':
        press(int(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 0)
    else:
        daemon()

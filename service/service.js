// Remote Remapper background service.
//
// Runs as root (elevated through Homebrew Channel). It owns LG Input Hook's
// keybinds.json while the Remote Remapper app is open:
//
//  * startCapture (subscription): saves the real key bindings to
//    keybinds.real.json, then rebinds every remappable button to a tiny
//    "capture" script so the buttons do nothing. It reports each press to the
//    app by reading LG Input Hook's key log.
//  * Edits made in the app go into keybinds.real.json.
//  * The real bindings come back when the app stops capturing, when its
//    subscription ends (the app closed or crashed), when the app stops sending
//    pings, when the service starts and finds a stale capture, at boot, and
//    from the capture script itself if a button is pressed while the app is
//    not on screen.

'use strict';

const Service = require('webos-service');
const childProcess = require('child_process');
const fs = require('fs');
const path = require('path');

const APP_ID = 'io.github.arcataroger.remoteremapper';
const SERVICE_ID = APP_ID + '.service';
const HOOK_DIR = '/home/root/.config/lginputhook';
const KEYBINDS = HOOK_DIR + '/keybinds.json';
const DIR = '/home/root/.config/remapper';
const REAL = DIR + '/keybinds.real.json';
const FLAG = DIR + '/capturing';
const LEARNED = DIR + '/learned.json';
const HOLDS = DIR + '/holds.json';
// Plugins: other apps that can be given a button (a manifest each, written by the app):
//   plugins/<id>.json  {"id", "name", "action": "what the button does", "description"}
// A button given to a plugin is "ignore" in LG Input Hook and listed in claims.json
// ({"<code>": {"plugin": "<id>"}}); the plugin reads its claims and watches the key log itself.
const PLUGINS_DIR = DIR + '/plugins';
const CLAIMS = DIR + '/claims.json';
const INIT_D = '/var/lib/webosbrew/init.d';
const BOOT_HOOK = INIT_D + '/remoteremapper';
const LOG_DIR = '/tmp';
const LOG_RE = /^lginput-hook-.*\.log$/;
const PING_TIMEOUT_MS = 8000;

// Buttons that are never captured: Power and Back keep their normal job, and
// the arrows, OK and the pointer click are how the app is driven.
const NEVER_CAPTURE = new Set([116, 412, 28, 103, 105, 106, 108, 272]);

const service = new Service(SERVICE_ID);

// ---------- files ----------

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  const prev = file === KEYBINDS ? mtimeSecond(KEYBINDS) : null;
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
  if (file === KEYBINDS) newSecond(prev);
}

// LG Input Hook reloads keybinds.json when its modification time changes, compared to the
// whole second (FINDINGS F1). Two changes in the same second (capture starting and ending,
// or a restore that moves in a file written in the same second) leave the hook on the old
// bindings. So every change to the file is given a time in a new second.
function mtimeSecond(file) {
  try {
    return Math.floor(fs.statSync(file).mtimeMs / 1000);
  } catch (e) {
    return null;
  }
}

function newSecond(prev) {
  const now = Date.now() / 1000;
  const t = Math.floor(now) === prev ? prev + 1 : now;
  try {
    fs.utimesSync(KEYBINDS, t, t);
  } catch (e) {}
}

function exists(file) {
  try {
    fs.accessSync(file);
    return true;
  } catch (e) {
    return false;
  }
}

// Copy the shell scripts out of the app package, so bindings that use them
// keep working if the app is removed, and install the boot hook.
function installScripts() {
  fs.mkdirSync(DIR + '/actions', { recursive: true });
  fs.mkdirSync(HOOK_DIR, { recursive: true });
  const src = path.join(__dirname, 'scripts');
  const copy = (from, to) => {
    fs.writeFileSync(to, fs.readFileSync(from));
    fs.chmodSync(to, 0o755);
  };
  for (const name of fs.readdirSync(src)) {
    const p = path.join(src, name);
    if (fs.statSync(p).isFile()) copy(p, path.join(DIR, name));
  }
  for (const name of fs.readdirSync(path.join(src, 'actions'))) {
    copy(path.join(src, 'actions', name), path.join(DIR, 'actions', name));
  }
  if (exists(INIT_D)) {
    fs.writeFileSync(
      BOOT_HOOK,
      '#!/bin/sh\n# Remote Remapper: undo a capture left over from before the restart.\n' +
        '[ -f ' + FLAG + ' ] && sh ' + DIR + '/restore.sh\n' +
        '# Buttons with a hold action: start the key daemon.\n' +
        '[ -s ' + HOLDS + ' ] && (python3 ' + DIR + '/keyd.py </dev/null >/dev/null 2>&1 &)\n',
    );
    fs.chmodSync(BOOT_HOOK, 0o755);
  }
}

// ---------- capture ----------

const capture = {
  active: false,
  codes: new Set(),
  subscriber: null,
  lastPing: 0,
  tails: new Map(), // log file -> read offset
  timer: null,
};

function realBindings() {
  return capture.active || exists(FLAG) ? readJson(REAL, {}) : readJson(KEYBINDS, {});
}

function writeCaptureBindings() {
  const binds = {};
  for (const code of capture.codes) {
    binds[String(code)] = { action: 'exec', command: 'sh ' + DIR + '/capture-key.sh ' + code };
  }
  writeJsonAtomic(KEYBINDS, binds);
}

function restoreReal(reason) {
  if (exists(REAL)) {
    const prev = mtimeSecond(KEYBINDS);
    fs.renameSync(REAL, KEYBINDS);
    newSecond(prev);
  }
  try {
    fs.unlinkSync(FLAG);
  } catch (e) {}
  console.log('remoteremapper: restored real bindings (' + reason + ')');
}

function stopCapture(reason) {
  if (capture.timer) clearInterval(capture.timer);
  capture.timer = null;
  capture.tails.clear();
  const sub = capture.subscriber;
  capture.subscriber = null;
  const wasActive = capture.active;
  capture.active = false;
  if (wasActive || exists(FLAG)) restoreReal(reason);
  if (sub) {
    try {
      sub.respond({ returnValue: true, subscribed: false, stopped: reason });
    } catch (e) {}
  }
}

function startTails() {
  capture.tails.clear();
  let files = [];
  try {
    files = fs.readdirSync(LOG_DIR).filter((f) => LOG_RE.test(f));
  } catch (e) {}
  for (const f of files) {
    const p = path.join(LOG_DIR, f);
    try {
      capture.tails.set(p, fs.statSync(p).size);
    } catch (e) {}
  }
}

function pollTails() {
  for (const [p, offset] of capture.tails) {
    let size;
    try {
      size = fs.statSync(p).size;
    } catch (e) {
      continue;
    }
    if (size < offset) {
      capture.tails.set(p, 0); // log was truncated
      continue;
    }
    if (size === offset) continue;
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - offset);
    fs.readSync(fd, buf, 0, buf.length, offset);
    fs.closeSync(fd);
    capture.tails.set(p, size);
    const re = /state=1 uinput_code=(\d+)/g;
    let m;
    const text = buf.toString('utf8');
    while ((m = re.exec(text))) {
      const code = parseInt(m[1], 10);
      if (capture.subscriber) {
        capture.subscriber.respond({ returnValue: true, subscribed: true, press: { code: code } });
      }
    }
  }
  if (capture.active && Date.now() - capture.lastPing > PING_TIMEOUT_MS) {
    stopCapture('no ping from the app');
  }
}

function captureCodesFrom(list) {
  const codes = new Set();
  for (const c of list || []) {
    const n = parseInt(c, 10);
    if (Number.isInteger(n) && n > 0 && !NEVER_CAPTURE.has(n)) codes.add(n);
  }
  return codes;
}

// ---------- holds (short press vs hold) ----------

function readHolds() {
  return readJson(HOLDS, {});
}

function readClaims() {
  return readJson(CLAIMS, {});
}

function listPlugins() {
  let names = [];
  try {
    names = fs.readdirSync(PLUGINS_DIR).filter((n) => n.endsWith('.json'));
  } catch (e) {
    return [];
  }
  const out = [];
  for (const n of names) {
    const m = readJson(path.join(PLUGINS_DIR, n), null);
    if (m && typeof m.id === 'string' && typeof m.name === 'string') {
      out.push({ id: m.id, name: m.name, action: String(m.action || 'Take this button'), description: String(m.description || '') });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// The key daemon reads holds.json itself; it only has to be running. A second
// copy exits at once (it takes a lock), so this can be called any time.
function startKeyd() {
  if (!Object.keys(readHolds()).length) return;
  try {
    const p = childProcess.spawn('python3', [DIR + '/keyd.py'], { detached: true, stdio: 'ignore' });
    p.unref();
  } catch (e) {
    console.error('remoteremapper: could not start keyd: ' + e.message);
  }
}

const ACTIONS_OK = ['ignore', 'launch', 'replace', 'exec'];
const validBinding = (b) => b && typeof b === 'object' && ACTIONS_OK.indexOf(b.action) >= 0;

// ---------- methods ----------

service.register('status', (message) => {
  message.respond({
    returnValue: true,
    root: process.getuid ? process.getuid() === 0 : false,
    capturing: capture.active,
    hookInstalled: exists(INIT_D + '/inputhook'),
  });
});

service.register(
  'startCapture',
  (message) => {
    if (!message.isSubscription) {
      message.respond({ returnValue: false, errorText: 'startCapture needs subscribe: true' });
      return;
    }
    if (capture.subscriber && capture.subscriber !== message) {
      // A second app instance: hand the capture over to the newest one.
      try {
        capture.subscriber.respond({ returnValue: true, subscribed: false, stopped: 'replaced' });
      } catch (e) {}
    }
    try {
      installScripts();
      if (!exists(FLAG)) {
        // Only copy the real bindings when no capture is in place: after a
        // crash the real file is the one to keep.
        writeJsonAtomic(REAL, readJson(KEYBINDS, {}));
        fs.writeFileSync(FLAG, String(Date.now()));
      }
      const real = readJson(REAL, {});
      capture.codes = captureCodesFrom([].concat(message.payload.codes || [], Object.keys(real)));
      capture.active = true;
      capture.subscriber = message;
      capture.lastPing = Date.now();
      writeCaptureBindings();
      startTails();
      if (!capture.timer) capture.timer = setInterval(pollTails, 80);
      message.respond({
        returnValue: true,
        subscribed: true,
        started: true,
        bindings: real,
        holds: readHolds(),
        claims: readClaims(),
        plugins: listPlugins(),
        captured: Array.from(capture.codes),
      });
    } catch (e) {
      stopCapture('error: ' + e.message);
      message.respond({ returnValue: false, errorText: String(e.message || e) });
    }
  },
  (message) => {
    if (capture.subscriber === message) stopCapture('app closed');
  },
);

service.register('stopCapture', (message) => {
  stopCapture('app asked');
  message.respond({ returnValue: true });
});

service.register('ping', (message) => {
  capture.lastPing = Date.now();
  message.respond({ returnValue: true, capturing: capture.active });
});

service.register('addCaptureCode', (message) => {
  const extra = captureCodesFrom([message.payload.code]);
  if (capture.active && extra.size) {
    for (const c of extra) capture.codes.add(c);
    writeCaptureBindings();
  }
  message.respond({ returnValue: true, captured: Array.from(capture.codes) });
});

service.register('getBindings', (message) => {
  message.respond({ returnValue: true, bindings: realBindings(), holds: readHolds(), claims: readClaims(), plugins: listPlugins() });
});

service.register('listPlugins', (message) => {
  message.respond({ returnValue: true, plugins: listPlugins() });
});

// What a button does on a short press and, optionally, when held.
// payload: { code, short: binding|null, hold: false }                     one action
//          { code, short: binding|null, long: binding|null, hold: true, ms }  press + hold
// null = the button's own job. With a hold, LG Input Hook ignores the button
// and the key daemon (keyd.py) times each press and runs the right action.
service.register('setButton', (message) => {
  const p = message.payload;
  const code = parseInt(p.code, 10);
  if (!Number.isInteger(code) || code <= 0 || code === 116 || code === 412) {
    message.respond({ returnValue: false, errorText: 'This button cannot be changed' });
    return;
  }
  const short = validBinding(p.short) ? p.short : null;
  const long = validBinding(p.long) ? p.long : null;
  const file = capture.active || exists(FLAG) ? REAL : KEYBINDS;
  try {
    installScripts();
    const binds = readJson(file, {});
    const holds = readHolds();
    const claims = readClaims();
    delete claims[String(code)];
    const plugin = p.plugin ? listPlugins().find((x) => x.id === p.plugin) : null;
    if (p.plugin && !plugin) {
      message.respond({ returnValue: false, errorText: 'No such plugin: ' + p.plugin });
      return;
    }
    if (plugin) {
      delete holds[String(code)];
      binds[String(code)] = { action: 'ignore' };
      claims[String(code)] = { plugin: plugin.id };
    } else if (p.hold) {
      holds[String(code)] = { short: short, long: long, ms: Math.max(250, Math.min(2000, parseInt(p.ms, 10) || 500)) };
      binds[String(code)] = { action: 'ignore' };
    } else {
      delete holds[String(code)];
      if (short) binds[String(code)] = short;
      else delete binds[String(code)];
    }
    writeJsonAtomic(HOLDS, holds);
    writeJsonAtomic(CLAIMS, claims);
    writeJsonAtomic(file, binds);
    if (capture.active) {
      capture.codes.add(code);
      writeCaptureBindings();
    }
    startKeyd();
    message.respond({ returnValue: true, bindings: binds, holds: holds, claims: claims });
  } catch (e) {
    message.respond({ returnValue: false, errorText: String(e.message || e) });
  }
});

// payload: { code, binding }  (binding null/undefined = back to normal)
service.register('setBinding', (message) => {
  const code = parseInt(message.payload.code, 10);
  if (!Number.isInteger(code) || code <= 0 || code === 116 || code === 412) {
    message.respond({ returnValue: false, errorText: 'This button cannot be changed' });
    return;
  }
  const file = capture.active || exists(FLAG) ? REAL : KEYBINDS;
  const binds = readJson(file, {});
  const holds = readHolds();
  if (holds[String(code)]) {
    delete holds[String(code)];
    writeJsonAtomic(HOLDS, holds);
  }
  const claims = readClaims();
  if (claims[String(code)]) {
    delete claims[String(code)];
    writeJsonAtomic(CLAIMS, claims);
  }
  const b = message.payload.binding;
  if (b && typeof b === 'object' && ['ignore', 'launch', 'replace', 'exec'].indexOf(b.action) >= 0) {
    binds[String(code)] = b;
  } else {
    delete binds[String(code)];
  }
  try {
    writeJsonAtomic(file, binds);
    if (capture.active) {
      // Keep the button captured while the app is open.
      capture.codes.add(code);
      writeCaptureBindings();
    }
    message.respond({ returnValue: true, bindings: binds });
  } catch (e) {
    message.respond({ returnValue: false, errorText: String(e.message || e) });
  }
});

service.register('listApps', (message) => {
  service.call('luna://com.webos.applicationManager/listApps', {}, (res) => {
    const apps = ((res.payload && res.payload.apps) || []).map((a) => {
      let icon = a.icon || '';
      if (icon && icon[0] !== '/' && a.folderPath) icon = a.folderPath + '/' + icon;
      return { id: a.id, title: a.title, icon: icon, visible: a.visible !== false, systemApp: !!a.systemApp };
    });
    message.respond({ returnValue: true, apps: apps });
  });
});

// A picture that ships with the TV (for example the remote illustrations in LG's
// user guide), as a data URL, so this app doesn't have to include a copy.
// payload: { path }  Only PNG/JPEG/SVG files under /usr/palm/applications/.
service.register('readImage', (message) => {
  const p = path.normalize(String(message.payload.path || ''));
  const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' };
  const type = types[path.extname(p).toLowerCase()];
  if (p.indexOf('/usr/palm/applications/') !== 0 || !type) {
    message.respond({ returnValue: false, errorText: 'Only pictures from installed TV apps can be read' });
    return;
  }
  fs.readFile(p, (err, data) => {
    if (err) {
      message.respond({ returnValue: false, errorText: err.code === 'ENOENT' ? 'Not on this TV: ' + p : String(err.message) });
      return;
    }
    message.respond({ returnValue: true, dataUrl: 'data:' + type + ';base64,' + data.toString('base64') });
  });
});

service.register('getLearned', (message) => {
  message.respond({ returnValue: true, learned: readJson(LEARNED, {}) });
});

// payload: { remote, button, code }
service.register('learn', (message) => {
  const p = message.payload;
  const learned = readJson(LEARNED, {});
  learned[p.remote] = learned[p.remote] || {};
  learned[p.remote][p.button] = parseInt(p.code, 10);
  try {
    fs.mkdirSync(DIR, { recursive: true });
    writeJsonAtomic(LEARNED, learned);
    message.respond({ returnValue: true, learned: learned });
  } catch (e) {
    message.respond({ returnValue: false, errorText: String(e.message || e) });
  }
});

// Keep the copied scripts and the boot hook up to date with this version.
try {
  installScripts();
} catch (e) {
  console.error('remoteremapper: installing scripts failed: ' + e.message);
}
startKeyd();

// A capture left behind by a crash or a killed service is undone at once.
try {
  if (exists(FLAG)) restoreReal('stale capture at service start');
} catch (e) {
  console.error('remoteremapper: restore at start failed: ' + e.message);
}

// After the Homebrew Channel has elevated this service, the running (non-root) copy has to go;
// the next call starts it again, as root.
service.register('quit', (message) => {
  message.respond({ returnValue: true });
  setTimeout(() => process.exit(0), 200);
});

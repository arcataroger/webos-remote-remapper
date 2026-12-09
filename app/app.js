/* Remote Remapper: a picture of your remote; press a button, choose what it does. */
(function () {
  'use strict';

  var APP_ID = 'io.github.arcataroger.remoteremapper';
  var SERVICE_ID = APP_ID + '.service';
  var SERVICE = 'luna://' + SERVICE_ID + '/';
  var HBCHANNEL = 'luna://org.webosbrew.hbchannel.service/';
  var ACTIONS_DIR = '/home/root/.config/remapper/actions/';

  // Key codes the app receives itself (DOM keyCode) and the matching LG codes.
  var DOM_KEYS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 461: 'back' };
  var NATIVE_CODES = { 116: 1, 412: 1, 28: 1, 103: 1, 105: 1, 106: 1, 108: 1, 272: 1 };

  // Keys a button can act like (LG Input Hook / Linux key codes, all in the TV's key table).
  var KEY_TARGETS = [
    ['Home', 773], ['Settings', 139], ['Back', 412], ['Exit', 174], ['Recent apps', 1008],
    ['Mute', 113], ['Volume up', 115], ['Volume down', 114],
    ['Channel up', 402], ['Channel down', 403],
    ['Play', 207], ['Pause', 119], ['Stop', 128], ['Rewind', 168], ['Fast-forward', 208],
    ['Skip back (previous)', 813], ['Skip ahead (next)', 814],
    ['Red', 398], ['Green', 399], ['Yellow', 400], ['Blue', 401],
    ['Info', 358], ['Subtitles', 799], ['Audio track', 798], ['Sleep timer', 795],
    ['Number 1', 2], ['Number 2', 3], ['Number 3', 4], ['Number 4', 5], ['Number 5', 6],
    ['Number 6', 7], ['Number 7', 8], ['Number 8', 9], ['Number 9', 10], ['Number 0', 11]
  ];

  var SETTINGS_PAGES = [['Picture', 'picture'], ['Sound', 'sound'], ['General', 'general'], ['System', 'system'], ['Network', 'network'], ['Support', 'support']];
  // HDMI-CEC controls for the device on the HDMI input that's on screen (LG's key names and spelling).
  var HDMI_KEYS = [
    ['Disc / top menu', 'webOS_CECPDiscMenu'], ['Info / pop-up menu', 'webOS_CECPInfoMenu'],
    ['Skip back 10 s', 'webOS_CECPSkipBackTen'], ['Skip ahead 30 s', 'webOS_CECPSkipFowardThirty'],
    ['Device home', 'webOS_CECPMediaHome']
  ];

  function exec(script) {
    return { action: 'exec', command: 'sh ' + ACTIONS_DIR + script };
  }

  var ACTIONS = [
    { id: 'default', label: 'Normal', detail: 'what it does out of the box', binding: null },
    { id: 'disable', label: 'Do nothing', binding: { action: 'ignore' } },
    { id: 'app', label: 'Open an app', sub: 'apps' },
    { id: 'input', label: 'Switch to an input', sub: 'inputs' },
    { id: 'key', label: 'Act like another button', sub: 'keys' },
    { id: 'plugin', label: 'Give to an app', sub: 'plugins' },
    { id: 'last-input', label: 'Flip to the last input and back', binding: exec('last-input.sh') },
    { id: 'sound', label: 'Sound: soundbar \u2194 Bluetooth headphones', binding: exec('sound-output.sh') },
    { id: 'hdmi', label: 'Control the HDMI device on screen', sub: 'hdmi' },
    { id: 'settings', label: 'Open a Settings page', sub: 'settings' },
    { id: 'quick', label: 'Open Quick Settings', binding: exec('quick-settings.sh') },
    { id: 'energy-up', label: 'Energy saving: brighter', binding: exec('energy-saving.sh up') },
    { id: 'energy-down', label: 'Energy saving: dimmer', binding: exec('energy-saving.sh down') },
    { id: 'screen', label: 'Turn the screen off / on', binding: exec('screen-off.sh') },
    { id: 'close', label: 'Close the app on screen', binding: exec('close-app.sh') }
  ];
  var SUB_TITLES = {
    apps: 'Open an app', inputs: 'Switch to an input', keys: 'Act like another button',
    settings: 'Open a Settings page', hdmi: 'Control the HDMI device', plugins: 'Give to an app'
  };

  // ---------- luna ----------

  function lunaCall(uri, params, onResponse) {
    if (typeof PalmServiceBridge === 'undefined') {
      setTimeout(function () {
        onResponse({ returnValue: false, errorText: 'Not running on a webOS TV' });
      }, 0);
      return { cancel: function () {} };
    }
    var bridge = new PalmServiceBridge();
    bridge.onservicecallback = function (msg) {
      var res;
      try { res = JSON.parse(msg); } catch (e) { res = { returnValue: false, errorText: 'Bad reply' }; }
      onResponse(res);
    };
    bridge.call(uri, JSON.stringify(params || {}));
    return bridge;
  }

  function call(method, params) {
    var uri = method.indexOf('luna://') === 0 ? method : SERVICE + method;
    return new Promise(function (resolve) {
      var done = false;
      lunaCall(uri, params, function (res) {
        if (done) return;
        done = true;
        resolve(res);
      });
    });
  }

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  function loadJson(url) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url);
      xhr.overrideMimeType('application/json');
      xhr.onload = function () {
        try { resolve(JSON.parse(xhr.responseText)); } catch (e) { reject(e); }
      };
      xhr.onerror = function () { reject(new Error('Could not load ' + url)); };
      xhr.send();
    });
  }

  // ---------- state ----------

  var S = {
    profile: null,
    buttons: [],
    byId: {},
    learned: {},
    bindings: {},
    holds: {}, // code -> { short, long, ms }: buttons with a hold action (run by keyd.py)
    claims: {}, // code -> { plugin }: buttons given to another app (a plugin)
    plugins: [], // [{ id, name, action, description }]: apps that can be given a button
    slot: 'short', // which action the menus change: 'short' (a press) or 'long' (a hold)
    apps: [],
    appsById: {},
    mode: 'boot', // boot, error, listen, picker, sub, learn
    selected: null, // button
    sub: null, // 'apps' | 'inputs' | 'keys'
    items: [],
    focus: 0,
    learnCode: null,
    learnIndex: 0,
    captureBridge: null,
    capturing: false,
    pingTimer: null
  };

  var $ = function (id) { return document.getElementById(id); };

  // ---------- describing bindings ----------

  function keyName(code) {
    for (var i = 0; i < KEY_TARGETS.length; i++) if (KEY_TARGETS[i][1] === code) return KEY_TARGETS[i][0];
    var b = buttonByCode(code);
    return b ? b.label : 'button ' + code;
  }

  function appTitle(id) {
    var a = S.appsById[id];
    if (a) return a.title;
    var m = /^com\.webos\.app\.hdmi(\d+)$/.exec(id);
    if (m) return 'HDMI ' + m[1];
    return id;
  }

  function isInputId(id) {
    return /^com\.webos\.app\.(hdmi\d+|livetv)$/.test(id);
  }

  function describe(b) {
    if (!b) return 'Normal';
    switch (b.action) {
      case 'ignore': return 'Does nothing';
      case 'launch': return (isInputId(b.id) ? 'Switches to ' : 'Opens ') + appTitle(b.id);
      case 'replace': return 'Acts like ' + keyName(b.keycode);
      case 'exec': {
        var c = b.command || '';
        if (/energy-saving\.sh\s+up/.test(c)) return 'Energy saving: brighter';
        if (/energy-saving\.sh\s+down/.test(c)) return 'Energy saving: dimmer';
        if (/screen-off\.sh/.test(c)) return 'Turns the screen off / on';
        if (/quick-settings\.sh/.test(c)) return 'Opens Quick Settings';
        if (/last-input\.sh/.test(c)) return 'Flips to the last input and back';
        if (/sound-output\.sh/.test(c)) return 'Switches sound: soundbar / headphones';
        if (/close-app\.sh/.test(c)) return 'Closes the app on screen';
        var m = /open-settings\.sh\s+(\w+)/.exec(c);
        if (m) return 'Opens ' + labelFor(SETTINGS_PAGES, m[1]) + ' settings';
        m = /hdmi-device\.sh\s+(\w+)/.exec(c);
        if (m) return 'HDMI device: ' + labelFor(HDMI_KEYS, m[1]);
        if (/homeplus-settings\.sh/.test(c)) return 'Opens Home+ Control Center';
        if (/homeplus-input\.sh/.test(c)) return 'Opens Home+ inputs';
        if (/homeplus-home\.sh/.test(c)) return 'Opens Home+';
        return 'Runs a custom command';
      }
    }
    return 'Custom';
  }

  function labelFor(list, value) {
    for (var i = 0; i < list.length; i++) if (list[i][1] === value) return list[i][0];
    return value;
  }

  // A button with a hold action, or null.
  function holdOf(b) {
    return S.holds[String(b.code)] || null;
  }

  // What a button does in a slot: 'short' (a press) or 'long' (a hold; undefined = no hold action).
  function current(b, slot) {
    var h = holdOf(b);
    if (slot === 'long') return h ? h.long : undefined;
    return h ? h.short : S.bindings[String(b.code)];
  }

  function describeHold(binding) {
    return binding ? describe(binding) : 'its normal hold';
  }

  // One line for a button: its press, and its hold if it has one.
  function pluginById(id) {
    for (var i = 0; i < S.plugins.length; i++) if (S.plugins[i].id === id) return S.plugins[i];
    return null;
  }

  function describeCode(code) {
    var c = S.claims[String(code)];
    if (c) {
      var pl = pluginById(c.plugin);
      return pl ? pl.name + ': ' + pl.action : 'Given to ' + c.plugin;
    }
    var h = S.holds[String(code)];
    if (h) return 'Press: ' + describe(h.short) + ' \u00b7 Hold: ' + describeHold(h.long);
    return describe(S.bindings[String(code)]);
  }

  function sameBinding(a, b) {
    if (!a || !b) return !a && !b;
    if (a.action !== b.action) return false;
    if (a.action === 'exec') return describe(a) === describe(b) && describe(a) !== 'Runs a custom command';
    if (a.action === 'launch') return a.id === b.id;
    if (a.action === 'replace') return a.keycode === b.keycode;
    return true;
  }

  // ---------- remote model ----------

  function applyProfile(profile, learned) {
    S.profile = profile;
    var mine = learned[profile.id] || {};
    S.buttons = profile.buttons.map(function (b) {
      var copy = {};
      for (var k in b) copy[k] = b[k];
      if (mine[b.id]) copy.code = mine[b.id];
      copy.role = b.role || 'remap';
      return copy;
    });
    S.byId = {};
    S.buttons.forEach(function (b) { S.byId[b.id] = b; });
  }

  function buttonByCode(code) {
    for (var i = 0; i < S.buttons.length; i++) if (S.buttons[i].code === code) return S.buttons[i];
    return null;
  }

  function captureCodes() {
    var codes = [];
    S.buttons.forEach(function (b) { if (b.code && b.role === 'remap') codes.push(b.code); });
    return codes.concat(S.profile.probeCodes || []);
  }

  // ---------- drawing ----------

  var SVGNS = 'http://www.w3.org/2000/svg';

  function el(name, attrs, parent) {
    var e = document.createElementNS(SVGNS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  function roundedRectPath(x, y, w, h, r, corners) {
    var tl = r, tr = r, br = r, bl = r;
    if (corners === 'top') { bl = br = 4; }
    if (corners === 'bottom') { tl = tr = 4; }
    if (corners === 'left') { tr = br = 4; }
    if (corners === 'right') { tl = bl = 4; }
    return 'M' + (x + tl) + ',' + y +
      'H' + (x + w - tr) + 'A' + tr + ',' + tr + ' 0 0 1 ' + (x + w) + ',' + (y + tr) +
      'V' + (y + h - br) + 'A' + br + ',' + br + ' 0 0 1 ' + (x + w - br) + ',' + (y + h) +
      'H' + (x + bl) + 'A' + bl + ',' + bl + ' 0 0 1 ' + x + ',' + (y + h - bl) +
      'V' + (y + tl) + 'A' + tl + ',' + tl + ' 0 0 1 ' + (x + tl) + ',' + y + 'Z';
  }

  function arcPath(cx, cy, r1, r2, a0, a1) {
    var gap = 2.5; // degrees between segments
    a0 += gap; a1 -= gap;
    function pt(r, a) {
      var t = a * Math.PI / 180;
      return (cx + r * Math.cos(t)).toFixed(2) + ',' + (cy + r * Math.sin(t)).toFixed(2);
    }
    return 'M' + pt(r2, a0) + 'A' + r2 + ',' + r2 + ' 0 0 1 ' + pt(r2, a1) +
      'L' + pt(r1, a1) + 'A' + r1 + ',' + r1 + ' 0 0 0 ' + pt(r1, a0) + 'Z';
  }

  var ICONS = {
    power: ['M12 4v7', 'M7.2 6.8a7 7 0 1 0 9.6 0'],
    help: ['M4 5h16v11H4z', 'M9 20h6', 'M12 16v4', { text: '?', x: 12, y: 13.6, size: 8 }],
    dashboard: ['M5.6 9.4A7 7 0 0 1 17.6 7.6', 'M18.4 14.6A7 7 0 0 1 6.4 16.4', 'M17.8 4v3.8H14', 'M6.2 20v-3.8H10', 'M9 15v-3l3-2.6 3 2.6v3z'],
    guide: ['M5 7h14', 'M5 10.5h14', { text: 'GUIDE', x: 12, y: 17.5, size: 5.4 }],
    ai: ['M8.5 8a4 4 0 1 0 0 8c1.7 0 2.6-1.4 3.5-4s1.8-4 3.5-4a4 4 0 1 1 0 8c-1.7 0-2.6-1.4-3.5-4S10.2 8 8.5 8z'],
    home: ['M4.5 11L12 4.5l7.5 6.5', 'M6.5 9.5V19h11V9.5'],
    numbers: [{ text: '123', x: 12, y: 9.5, size: 7.5 }, { dot: [7, 17.5] }, { dot: [12, 17.5] }, { dot: [17, 17.5] }],
    back: ['M9 6L4.5 10.5 9 15', 'M4.5 10.5H15a4.5 4.5 0 0 1 0 9h-3'],
    settings: ['gear'],
    plus: ['M12 7v10', 'M7 12h10'],
    minus: ['M7 12h10'],
    'chevron-up': ['M7 14l5-5 5 5'],
    'chevron-down': ['M7 10l5 5 5-5'],
    wheel: ['M10.5 6h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z', 'M10.5 9.5h3', 'M10.5 12h3', 'M10.5 14.5h3']
  };

  function drawIcon(name, cx, cy, size, parent) {
    var parts = ICONS[name];
    if (!parts) return;
    var g = el('g', { transform: 'translate(' + (cx - size / 2) + ',' + (cy - size / 2) + ') scale(' + (size / 24) + ')' }, parent);
    parts.forEach(function (p) {
      if (typeof p === 'string') {
        if (p === 'gear') {
          el('circle', { cx: 12, cy: 12, r: 3, 'class': 'icon' }, g);
          el('circle', { cx: 12, cy: 12, r: 6.5, 'class': 'icon' }, g);
          for (var i = 0; i < 8; i++) {
            var t = i * Math.PI / 4;
            el('path', { d: 'M' + (12 + 6.5 * Math.cos(t)) + ',' + (12 + 6.5 * Math.sin(t)) + 'L' + (12 + 9.2 * Math.cos(t)) + ',' + (12 + 9.2 * Math.sin(t)), 'class': 'icon', 'stroke-width': 2.6 }, g);
          }
        } else {
          el('path', { d: p, 'class': 'icon' }, g);
        }
      } else if (p.text) {
        var t2 = el('text', { x: p.x, y: p.y, 'font-size': p.size, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'class': 'icon-fill', 'font-weight': 700 }, g);
        t2.textContent = p.text;
      } else if (p.dot) {
        el('circle', { cx: p.dot[0], cy: p.dot[1], r: 1.4, 'class': 'icon-fill' }, g);
      }
    });
  }

  function drawRemote() {
    var svg = $('remote');
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var p = S.profile;
    svg.setAttribute('viewBox', p.viewBox.join(' '));
    var body = p.body;
    var img = S.imageHref; // the maker's own picture, read from the TV (see loadImage)
    svg.setAttribute('class', img ? 'has-image' : '');
    if (img) {
      // The picture of the remote, with hotspots drawn over it.
      var pic = el('image', { href: img, x: p.viewBox[0], y: p.viewBox[1], width: p.viewBox[2], height: p.viewBox[3] }, svg);
      pic.addEventListener('error', function () { S.imageHref = null; drawRemote(); });
    } else {
      el('rect', { x: body.x, y: body.y, width: body.w, height: body.h, rx: body.r, 'class': 'body' }, svg);
    }

    (img ? [] : p.decorations || []).forEach(function (d) {
      if (d.type === 'text') {
        var t = el('text', { x: d.x, y: d.y, 'font-size': d.size || 12, 'text-anchor': 'middle', 'class': 'deco' }, svg);
        t.textContent = d.text;
      } else if (d.type === 'dots') {
        for (var r = 0; r < 3; r++) for (var c = 0; c < 2; c++) {
          if (r === 1 && c === 1) continue;
          el('circle', { cx: d.cx + c * 9, cy: d.cy - 9 + r * 9, r: 2.4, 'class': 'deco-dot' }, svg);
        }
      }
    });

    S.buttons.forEach(function (b) {
      var g = el('g', { 'class': 'btn', 'data-id': b.id }, svg);
      var shape;
      if (b.shape === 'circle') {
        shape = el('circle', { cx: b.cx, cy: b.cy, r: b.r, 'class': 'btn-shape' }, g);
        if (b.fill && !img) shape.style.fill = b.fill;
        if (!img) drawIcon(b.icon, b.cx, b.cy, b.r * 1.15, g);
      } else if (b.shape === 'rect') {
        el('path', { d: roundedRectPath(b.x, b.y, b.w, b.h, b.r, b.corners), 'class': 'btn-shape' }, g);
        var cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        if (b.text) {
          var t = el('text', { x: cx, y: cy, 'font-size': b.textSize || 16, 'font-weight': b.textWeight || 700, fill: b.textColor || '#fff', 'text-anchor': 'middle', 'dominant-baseline': 'central', 'class': 'label-text' }, g);
          t.textContent = b.text;
        } else if (!img) {
          drawIcon(b.icon, cx, cy, b.h * 0.8, g);
        }
      } else if (b.shape === 'arc') {
        el('path', { d: arcPath(b.cx, b.cy, b.r1, b.r2, b.a0, b.a1), 'class': 'btn-shape' }, g);
      }
      g.addEventListener('click', function () { onButton(b, 'pointer'); });
    });
    refreshRemote();
  }

  function refreshRemote() {
    S.buttons.forEach(function (b) {
      var g = document.querySelector('#remote .btn[data-id="' + b.id + '"]');
      if (!g) return;
      var cls = ['btn'];
      if (b.role === 'fixed') cls.push('fixed');
      if (b.role === 'nav') cls.push('nav');
      if (!b.code && b.role === 'remap') cls.push('unknown');
      if (b.code && (S.bindings[String(b.code)] || S.holds[String(b.code)] || S.claims[String(b.code)])) cls.push('changed');
      var sel = (S.mode === 'learn') ? learnCandidates()[S.learnIndex] : S.selected;
      if (sel && sel.id === b.id && S.mode !== 'listen') cls.push('selected');
      g.setAttribute('class', cls.join(' '));
    });
  }

  function flash(b) {
    var g = document.querySelector('#remote .btn[data-id="' + b.id + '"]');
    if (!g) return;
    g.classList.add('flash');
    setTimeout(function () { g.classList.remove('flash'); }, 450);
  }

  // ---------- panel ----------

  function setText(id, text, html) {
    var e = $(id);
    if (html) e.innerHTML = text; else e.textContent = text;
  }

  var noticeTimer = null;
  function notice(text, kind, sticky) {
    var n = $('notice');
    n.textContent = text;
    n.className = 'notice' + (kind ? ' ' + kind : '');
    n.hidden = !text;
    clearTimeout(noticeTimer);
    if (text && !sticky) noticeTimer = setTimeout(function () { n.hidden = true; }, 6000);
  }

  var toastTimer = null;
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2600);
  }

  function footer(parts) {
    $('footer').innerHTML = parts.map(function (p) {
      return '<span><span class="key">' + p[0] + '</span>' + p[1] + '</span>';
    }).join('');
  }

  function renderList() {
    var list = $('list');
    list.innerHTML = '';
    if (S.mode === 'listen') {
      // Only buttons on this remote: bindings for other codes (another app's, or
      // another remote's) are left alone and not listed.
      var codes = Object.keys(S.bindings).filter(function (c) { return buttonByCode(+c); });
      var sec = document.createElement('div');
      sec.className = 'section';
      sec.textContent = 'Changed buttons';
      list.appendChild(sec);
      if (!codes.length) {
        var e = document.createElement('div');
        e.className = 'empty';
        e.textContent = 'None yet. Every button does its normal job.';
        list.appendChild(e);
        return;
      }
      codes.sort(function (a, b) {
        var ba = buttonByCode(+a), bb = buttonByCode(+b);
        var ia = ba ? S.buttons.indexOf(ba) : 999, ib = bb ? S.buttons.indexOf(bb) : 999;
        return ia - ib || a - b;
      }).forEach(function (code) {
        var b = buttonByCode(+code);
        var row = document.createElement('div');
        row.className = 'item static';
        row.innerHTML = '<span class="item-label"></span><span class="item-detail"></span>';
        row.children[0].textContent = b.label;
        row.children[1].textContent = describeCode(code);
        list.appendChild(row);
      });
      return;
    }
    if (S.mode === 'learn') return;

    S.items.forEach(function (it, i) {
      var row = document.createElement('div');
      row.className = 'item' + (i === S.focus ? ' focused' : '');
      var icon = '';
      if (it.icon !== undefined) {
        icon = it.icon
          ? '<img class="item-icon" src="' + it.icon + '">'
          : '<span class="item-icon">' + (it.letter || '') + '</span>';
      }
      row.innerHTML =
        '<span class="check">' + (it.check ? '✓' : '') + '</span>' + icon +
        '<span class="item-label"></span>' +
        (it.detail ? '<span class="item-detail"></span>' : '') +
        (it.more ? '<span class="more">›</span>' : '');
      row.querySelector('.item-label').textContent = it.label;
      if (it.detail) row.querySelector('.item-detail').textContent = it.detail;
      var img = row.querySelector('img');
      if (img) {
        img.onerror = function () {
          var span = document.createElement('span');
          span.className = 'item-icon';
          span.textContent = it.letter || '';
          img.parentNode.replaceChild(span, img);
        };
      }
      row.addEventListener('mousemove', function (e) {
        if (e.screenX === lastPointer.x && e.screenY === lastPointer.y) return;
        lastPointer.x = e.screenX; lastPointer.y = e.screenY;
        setFocus(i);
      });
      row.addEventListener('click', function () { setFocus(i); choose(); });
      list.appendChild(row);
    });
    scrollFocused();
  }

  var lastPointer = { x: -1, y: -1 };

  function scrollFocused() {
    var list = $('list');
    var row = list.children[S.focus];
    if (!row) return;
    // .list is position: relative, so offsetTop is already measured from its top.
    var top = row.offsetTop, bottom = top + row.offsetHeight, pad = 12;
    if (top - pad < list.scrollTop) list.scrollTop = Math.max(0, top - pad);
    else if (bottom + pad > list.scrollTop + list.clientHeight) list.scrollTop = bottom + pad - list.clientHeight;
  }

  function setFocus(i) {
    if (i < 0 || i >= S.items.length || i === S.focus) return;
    var rows = $('list').children;
    if (rows[S.focus]) rows[S.focus].classList.remove('focused');
    S.focus = i;
    if (rows[i]) rows[i].classList.add('focused');
    scrollFocused();
  }

  function render() {
    var listenFooter = [['Back', 'Close'], ['Power', 'Still turns the TV off']];
    if (S.mode === 'boot') {
      setText('title', 'Getting ready…');
      setText('subtitle', '');
      footer([]);
    } else if (S.mode === 'error') {
      footer([['Back', 'Close']]);
    } else if (S.mode === 'listen') {
      setText('title', 'Press a button on your remote');
      setText('subtitle', 'Or point at it in the picture and click. While this screen is open, buttons only pick what to change: <b>Power</b> and <b>Back</b> work as usual.', true);
      footer(listenFooter);
    } else if (S.mode === 'picker') {
      var b = S.selected;
      var held = S.slot === 'long';
      setText('title', b.label + (held ? ': when held' : ''));
      setText('subtitle', 'Now: <b>' + escapeHtml(describeCode(b.code)) + '</b>. ' +
        (held ? 'Choose what holding it (half a second) should do.' : 'Choose what it should do.'), true);
      footer([['OK', 'Choose'], ['Back', held ? 'Up a level' : 'Cancel']]);
    } else if (S.mode === 'sub') {
      setText('title', S.selected.label + (S.slot === 'long' ? ' (held)' : '') + ': ' + SUB_TITLES[S.sub]);
      setText('subtitle', 'Now: <b>' + escapeHtml(describeCode(S.selected.code)) + '</b>', true);
      footer([['OK', 'Choose'], ['Back', 'Up a level']]);
    } else if (S.mode === 'learn') {
      var c = learnCandidates()[S.learnIndex];
      setText('title', 'Which button was that?');
      setText('subtitle',
        'This remote sent a button this app hasn’t seen before (code ' + S.learnCode + '). ' +
        'Use <b>← →</b> to light up the button you pressed, or click it, then press <b>OK</b>.' +
        (c ? '<br><br>Lit now: <b>' + escapeHtml(c.label) + '</b>' : ''), true);
      footer([['← →', 'Pick'], ['OK', 'That’s the one'], ['Back', 'Skip']]);
    }
    renderList();
    refreshRemote();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // ---------- menus ----------

  function subOf(binding) {
    if (!binding) return null;
    if (binding.action === 'launch') return isInputId(binding.id) ? 'inputs' : 'apps';
    if (binding.action === 'replace') return 'keys';
    if (binding.action === 'exec' && /open-settings\.sh/.test(binding.command)) return 'settings';
    if (binding.action === 'exec' && /hdmi-device\.sh/.test(binding.command)) return 'hdmi';
    return null;
  }

  function pickerItems(b) {
    var slot = S.slot;
    var cur = current(b, slot);
    var h = holdOf(b);
    var items = [];
    if (slot === 'long') {
      items.push({
        label: 'No hold action',
        detail: 'holding does what it normally does',
        check: !h,
        run: function () { saveButton({ code: b.code, hold: false, short: current(b, 'short') || null }); }
      });
    }
    var claim = S.claims[String(b.code)];
    ACTIONS.forEach(function (a) {
      if (slot === 'long' && a.id === 'default') return; // "No hold action" covers it
      if (a.id === 'plugin') {
        if (slot === 'long' || !S.plugins.length) return;  // a plugin takes the whole button
        var pl = claim && pluginById(claim.plugin);
        items.push({
          label: a.label, more: true, check: !!claim,
          detail: claim ? (pl ? pl.name : claim.plugin) : '',
          run: function () { openSub('plugins'); }
        });
        return;
      }
      if (claim && slot === 'short') {                    // claimed: nothing else is checked
        items.push({ label: a.label, detail: a.detail, check: false, more: !!a.sub,
          run: function () { if (a.sub) openSub(a.sub); else save(a.binding); } });
        return;
      }
      var check = h || slot === 'short' ? (a.sub ? subOf(cur) === a.sub : sameBinding(a.binding, cur)) : false;
      if (slot === 'long' && cur === undefined) check = false;
      var detail = a.detail;
      if (check && a.sub) detail = describe(cur).replace(/^(Opens|Switches to|Acts like|HDMI device: ) ?/, '');
      items.push({
        label: a.label,
        detail: detail,
        check: check,
        more: !!a.sub,
        run: function () {
          if (a.sub) openSub(a.sub);
          else save(a.binding);
        }
      });
    });
    if (slot === 'short' && !claim) {
      items.push({
        label: 'When held',
        detail: h ? describeHold(h.long) : 'nothing extra',
        more: true,
        run: function () { openPicker(b, 'long'); }
      });
    }
    return items;
  }

  function subItems(kind) {
    var cur = current(S.selected, S.slot);
    if (kind === 'plugins') {
      var claim = S.claims[String(S.selected.code)];
      return S.plugins.map(function (pl) {
        return {
          label: pl.name + ': ' + pl.action,
          detail: pl.description,
          check: !!claim && claim.plugin === pl.id,
          run: function () { saveButton({ code: S.selected.code, hold: false, plugin: pl.id }); }
        };
      });
    }
    if (kind === 'settings' || kind === 'hdmi') {
      var list = kind === 'settings' ? SETTINGS_PAGES : HDMI_KEYS;
      var script = kind === 'settings' ? 'open-settings.sh ' : 'hdmi-device.sh ';
      return list.map(function (x) {
        var binding = exec(script + x[1]);
        return {
          label: x[0],
          check: sameBinding(binding, cur),
          run: function () { save(binding); }
        };
      });
    }
    if (kind === 'keys') {
      return KEY_TARGETS.filter(function (k) { return k[1] !== S.selected.code; }).map(function (k) {
        return {
          label: k[0],
          check: cur && cur.action === 'replace' && cur.keycode === k[1],
          run: function () { save({ action: 'replace', keycode: k[1] }); }
        };
      });
    }
    var apps = S.apps.filter(function (a) {
      if (a.id === APP_ID) return false;
      return kind === 'inputs' ? isInputId(a.id) : (a.visible && !isInputId(a.id));
    });
    if (kind === 'inputs' && !apps.length) {
      apps = [1, 2, 3, 4].map(function (n) { return { id: 'com.webos.app.hdmi' + n, title: 'HDMI ' + n }; });
    }
    apps.sort(function (x, y) { return x.title.localeCompare(y.title); });
    return apps.map(function (a) {
      return {
        label: a.title,
        icon: a.icon ? 'file://' + a.icon : '',
        letter: (a.title || '?').charAt(0).toUpperCase(),
        check: cur && cur.action === 'launch' && cur.id === a.id,
        run: function () { save({ action: 'launch', id: a.id }); }
      };
    });
  }

  function focusChecked() {
    S.focus = 0;
    for (var i = 0; i < S.items.length; i++) if (S.items[i].check) { S.focus = i; break; }
  }

  function openPicker(b, slot) {
    S.mode = 'picker';
    S.selected = b;
    S.slot = slot || 'short';
    S.items = pickerItems(b);
    focusChecked();
    notice('');
    render();
  }

  function openSub(kind) {
    S.mode = 'sub';
    S.sub = kind;
    S.items = subItems(kind);
    focusChecked();
    render();
  }

  function toListen() {
    S.mode = 'listen';
    S.selected = null;
    S.items = [];
    render();
  }

  function choose() {
    var it = S.items[S.focus];
    if (it) it.run();
  }

  // Save the chosen action into the slot being edited (a press or a hold).
  function save(binding) {
    var b = S.selected, h = holdOf(b);
    if (S.slot === 'long') saveButton({ code: b.code, hold: true, short: current(b, 'short') || null, long: binding });
    else if (h) saveButton({ code: b.code, hold: true, short: binding, long: h.long });
    else saveButton({ code: b.code, hold: false, short: binding });
  }

  function saveButton(payload) {
    var b = S.selected;
    if (payload.hold && payload.short && payload.short.action === 'ignore' && !S.holds[String(b.code)] && S.slot === 'long') {
      payload.short = null; // the press keeps its normal job when a hold is first added
    }
    call('setButton', payload).then(function (res) {
      if (!res.returnValue) {
        notice('Couldn\u2019t save: ' + (res.errorText || 'unknown error'), 'error');
        return;
      }
      S.bindings = res.bindings || S.bindings;
      S.holds = res.holds || S.holds;
      S.claims = res.claims || S.claims;
      toast(b.label + ': ' + describeCode(b.code));
      toListen();
    });
  }

  // ---------- learning ----------

  function learnCandidates() {
    var unknown = S.buttons.filter(function (b) { return b.role === 'remap' && !b.code; });
    var rest = S.buttons.filter(function (b) { return b.role === 'remap' && b.code; });
    return unknown.concat(rest);
  }

  function startLearn(code) {
    S.mode = 'learn';
    S.learnCode = code;
    S.learnIndex = 0;
    notice('');
    render();
  }

  function confirmLearn(b) {
    var code = S.learnCode;
    call('learn', { remote: S.profile.id, button: b.id, code: code }).then(function (res) {
      if (!res.returnValue) {
        notice('Couldn’t save: ' + (res.errorText || 'unknown error'), 'error');
        return;
      }
      S.learned = res.learned;
      // Another button may have had this code before: clear it.
      S.buttons.forEach(function (x) { if (x.code === code && x.id !== b.id) x.code = null; });
      b.code = code;
      call('addCaptureCode', { code: code });
      toast('Got it: that was ' + b.label);
      drawRemote();
      openPicker(b);
    });
  }

  // ---------- input ----------

  function onButton(b, via) {
    if (S.mode === 'boot' || S.mode === 'error') return;
    if (S.mode === 'learn' && via === 'pointer') {
      if (b.role !== 'remap') return;
      confirmLearn(b);
      return;
    }
    flash(b);
    if (b.role === 'fixed') {
      notice(b.label + ' always keeps its normal job, so it can’t be changed.');
      return;
    }
    if (b.role === 'nav') {
      notice('The arrows and OK move around this screen, so they keep their normal job.');
      return;
    }
    if (!b.code) {
      notice('This app doesn’t know the ' + b.label + ' button yet. Press it on your remote once to teach it.');
      return;
    }
    openPicker(b);
  }

  function onRemotePress(code) {
    if (NATIVE_CODES[code]) return; // the page gets these as normal keys
    if (S.mode === 'boot' || S.mode === 'error') return;
    var b = buttonByCode(code);
    if (b) {
      onButton(b, 'remote');
    } else if (S.mode !== 'learn') {
      startLearn(code);
    }
  }

  function onKey(name) {
    if (S.mode === 'error' || S.mode === 'boot') {
      if (name === 'back') exitApp();
      return;
    }
    if (S.mode === 'listen') {
      if (name === 'back') { exitApp(); return; }
      var map = { up: 'up', down: 'down', left: 'left', right: 'right', ok: 'ok' };
      var b = S.byId[map[name]];
      if (b) onButton(b, 'remote');
      return;
    }
    if (S.mode === 'learn') {
      var n = learnCandidates().length;
      if (name === 'back') { toListen(); return; }
      if (name === 'right' || name === 'down') { S.learnIndex = (S.learnIndex + 1) % n; render(); }
      if (name === 'left' || name === 'up') { S.learnIndex = (S.learnIndex - 1 + n) % n; render(); }
      if (name === 'ok') confirmLearn(learnCandidates()[S.learnIndex]);
      return;
    }
    // picker / sub
    if (name === 'back') {
      if (S.mode === 'sub') openPicker(S.selected, S.slot);
      else if (S.slot === 'long') openPicker(S.selected, 'short');
      else toListen();
      return;
    }
    if (name === 'up') setFocus(S.focus - 1);
    if (name === 'down') setFocus(S.focus + 1);
    if (name === 'ok') choose();
  }

  var wheelAcc = 0;
  $('list').addEventListener('wheel', function (e) {
    if (S.mode !== 'picker' && S.mode !== 'sub') return; // the changed-buttons list just scrolls
    e.preventDefault();
    // A wheel notch (one event, |delta| >= 40 or line mode) is one row; small
    // deltas from touchpads add up to a row every 100 px.
    var step = 0;
    if (e.deltaMode !== 0 || Math.abs(e.deltaY) >= 40) {
      step = e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0;
      wheelAcc = 0;
    } else {
      wheelAcc += e.deltaY;
      if (Math.abs(wheelAcc) >= 100) { step = wheelAcc > 0 ? 1 : -1; wheelAcc = 0; }
    }
    if (step) setFocus(Math.max(0, Math.min(S.items.length - 1, S.focus + step)));
  }, { passive: false });

  document.addEventListener('keydown', function (e) {
    var name = DOM_KEYS[e.keyCode];
    if (!name && (e.keyCode === 27 || e.keyCode === 8)) name = 'back'; // desktop browser
    if (!name) return;
    e.preventDefault();
    onKey(name);
  });

  // ---------- capture lifecycle ----------

  // Take over the buttons again after the service lost the capture (it was
  // restarted or crashed, and has already put the real bindings back).
  function recapture() {
    if (S.captureBridge) { try { S.captureBridge.cancel(); } catch (e) {} }
    S.captureBridge = null;
    S.capturing = false;
    if (document.hidden || S.mode === 'boot' || S.mode === 'error') return;
    S.retries = (S.retries || 0) + 1;
    if (S.retries > 5) {
      showError('Lost contact with the app’s background service. Your buttons are back to their real settings. Close the app and open it again.');
      return;
    }
    setTimeout(startCapture, 1000);
  }

  function startCapture() {
    if (S.captureBridge) return;
    var bridge = lunaCall(SERVICE + 'startCapture', { subscribe: true, codes: captureCodes() }, function (res) {
      if (S.captureBridge !== bridge) return; // a reply for an abandoned subscription
      if (res.started) {
        S.capturing = true;
        S.retries = 0;
        S.bindings = res.bindings || {};
        S.holds = res.holds || {};
        S.claims = res.claims || {};
        S.plugins = res.plugins || [];
        if (S.mode === 'boot') toListen(); else render();
      } else if (res.press) {
        onRemotePress(res.press.code);
      } else if (res.stopped === 'app asked') {
        S.capturing = false;
        S.captureBridge = null;
      } else if (res.stopped || res.returnValue === false) {
        if (res.returnValue === false && S.mode === 'boot') {
          S.captureBridge = null;
          showError('Couldn’t take over the remote buttons: ' + (res.errorText || 'unknown error'));
        } else {
          recapture();
        }
      }
    });
    S.captureBridge = bridge;
    clearInterval(S.pingTimer);
    S.pingTimer = setInterval(function () {
      call('ping', {}).then(function (res) {
        if (res.returnValue && !res.capturing && S.capturing && !document.hidden) recapture();
      });
    }, 2000);
  }

  function stopCapture() {
    clearInterval(S.pingTimer);
    S.pingTimer = null;
    if (S.captureBridge) {
      try { S.captureBridge.cancel(); } catch (e) {}
      S.captureBridge = null;
    }
    S.capturing = false;
    return call('stopCapture', {});
  }

  function exitApp() {
    var done = false;
    function close() {
      if (done) return;
      done = true;
      window.close();
    }
    stopCapture().then(close);
    setTimeout(close, 800);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopCapture();
    } else if (S.mode !== 'boot' && S.mode !== 'error') {
      startCapture();
    }
  });

  function showError(text) {
    S.mode = 'error';
    setText('title', 'Something’s missing');
    setText('subtitle', '');
    $('list').innerHTML = '';
    notice(text, 'error', true);
    render();
  }

  // ---------- start ----------

  function ensureRoot() {
    return call('status', {}).then(function (st) {
      if (st.returnValue === false) throw new Error('The app’s background service didn’t answer: ' + (st.errorText || ''));
      if (st.root) return st;
      setText('subtitle', 'Asking Homebrew Channel for root access…');
      // The Homebrew Channel elevates the service; the running (non-root) copy then quits,
      // and the next call starts it again as root. Works whatever installed the app.
      var execError = '';
      return call(HBCHANNEL + 'elevateService', { id: SERVICE_ID }).then(function (r) {
        if (r.returnValue === false) execError = r.errorText || 'no reply';
        return call('quit', {});
      }).then(function () {
        return sleep(1500).then(function () { return call('status', {}); });
      }).then(function (st2) {
        // Judge by the result, not by the command's exit status.
        if (!st2.root) {
          throw new Error('Homebrew Channel couldn’t give this app root access' + (execError ? ' (' + execError + ')' : '') +
            '. Check that Homebrew Channel shows root status OK, then open this app again.');
        }
        return st2;
      });
    });
  }

  // The remote's picture: a file that ships with the TV (profile image.tvPath),
  // read by the service; or a file next to the profile (image.file). Without
  // either, drawRemote() draws the remote from its shapes.
  function loadImage(profile) {
    S.imageHref = null;
    var im = profile.image || {};
    if (im.file) { S.imageHref = 'remotes/' + im.file; return Promise.resolve(); }
    if (!im.tvPath) return Promise.resolve();
    return call('readImage', { path: im.tvPath }).then(function (r) {
      if (r.returnValue && r.dataUrl) S.imageHref = r.dataUrl;
    });
  }

  function start() {
    render();
    var index;
    loadJson('remotes/index.json').then(function (idx) {
      index = idx;
      var entry = idx.remotes.filter(function (r) { return r.id === idx.default; })[0] || idx.remotes[0];
      return loadJson('remotes/' + entry.file);
    }).then(function (profile) {
      S.profile = profile;
      setText('remote-name', profile.name);
      return ensureRoot();
    }).then(function (st) {
      if (!st.hookInstalled) {
        throw new Error('LG Input Hook isn’t set up. Install it from Homebrew Channel and open it once, then open this app again.');
      }
      return Promise.all([call('getLearned', {}), call('listApps', {})]);
    }).then(function (r) {
      S.learned = r[0].learned || {};
      S.apps = r[1].apps || [];
      S.appsById = {};
      S.apps.forEach(function (a) { S.appsById[a.id] = a; });
      applyProfile(S.profile, S.learned);
      return loadImage(S.profile);
    }).then(function () {
      drawRemote();
      startCapture();
    }).catch(function (e) {
      if (S.profile && !S.buttons.length) { applyProfile(S.profile, {}); drawRemote(); }
      showError(e.message || String(e));
    });
  }

  window.addEventListener('load', start);
  // For testing in a desktop browser (see dev-mock.js).
  window.__remapper = { state: S, press: onRemotePress, key: onKey };
})();

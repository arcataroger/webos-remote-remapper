/* Desktop-browser stand-in for the TV's services. Not packaged into the IPK.
   window.__mock.press(code) simulates a remote button arriving from the service. */
(function () {
  'use strict';
  var bindings = {
    '139': { action: 'exec', command: 'sh /home/root/.config/lginputhook/homeplus-settings.sh' },
    '241': { action: 'exec', command: 'sh /home/root/.config/lginputhook/homeplus-input.sh' },
    '402': { action: 'exec', command: 'sh /home/root/.config/lginputhook/energy-saving.sh up' },
    '403': { action: 'exec', command: 'sh /home/root/.config/lginputhook/energy-saving.sh down' },
    '1037': { action: 'ignore' }, '1038': { action: 'ignore' }, '1042': { action: 'ignore' },
    '1043': { action: 'ignore' }, '1086': { action: 'ignore' }, '1107': { action: 'ignore' }
  };
  var learned = {};
  var holds = {};
  var claims = {};
  var plugins = [{ id: 'io.github.arcataroger.voicesearch', name: 'Voice Search', action: 'Push to talk', description: 'Hold to talk, let go to search' }];
  var apps = [
    ['netflix', 'Netflix'], ['youtube.leanback.v4', 'YouTube AdFree'], ['com.apple.appletv', 'Apple TV'],
    ['com.peacock.tv', 'Peacock'], ['com.wbd.stream', 'HBO Max'], ['spotify-beehive', 'Spotify'],
    ['com.limelight.webos', 'Moonlight'], ['com.github.pbalazaar.homeplus', 'Home+'],
    ['org.webosbrew.hbchannel', 'Homebrew Channel'], ['com.webos.app.hdmi1', 'HDMI 1'],
    ['com.webos.app.hdmi2', 'HDMI 2'], ['com.webos.app.hdmi3', 'HDMI 3'], ['com.webos.app.hdmi4', 'HDMI 4'],
    ['com.webos.app.livetv', 'Live TV']
  ].map(function (a) { return { id: a[0], title: a[1], icon: '', visible: true, systemApp: false }; });
  var captureCb = null;

  function reply(cb, obj, delay) { setTimeout(function () { cb(JSON.stringify(obj)); }, delay || 30); }

  function Bridge() {}
  Bridge.prototype.call = function (uri, json) {
    var self = this;
    var p = JSON.parse(json || '{}');
    var m = uri.replace(/^luna:\/\/[^/]+\//, '');
    var cb = function (s) { if (self.onservicecallback) self.onservicecallback(s); };
    if (uri.indexOf('hbchannel') >= 0) return reply(cb, { returnValue: true });
    switch (m) {
      case 'status': return reply(cb, { returnValue: true, root: true, capturing: !!captureCb, hookInstalled: true });
      case 'startCapture':
        captureCb = cb;
        return reply(cb, { returnValue: true, subscribed: true, started: true, bindings: bindings, holds: holds, claims: claims, plugins: plugins });
      case 'stopCapture': captureCb = null; return reply(cb, { returnValue: true });
      case 'ping': return reply(cb, { returnValue: true, capturing: !!captureCb });
      case 'addCaptureCode': return reply(cb, { returnValue: true });
      case 'getBindings': return reply(cb, { returnValue: true, bindings: bindings });
      case 'setButton':
        delete claims[String(p.code)];
        if (p.plugin) {
          delete holds[String(p.code)];
          bindings[String(p.code)] = { action: 'ignore' };
          claims[String(p.code)] = { plugin: p.plugin };
        } else if (p.hold) {
          holds[String(p.code)] = { short: p.short || null, long: p.long || null, ms: 500 };
          bindings[String(p.code)] = { action: 'ignore' };
        } else {
          delete holds[String(p.code)];
          if (p.short) bindings[String(p.code)] = p.short; else delete bindings[String(p.code)];
        }
        return reply(cb, { returnValue: true, bindings: bindings, holds: holds, claims: claims });
      case 'setBinding':
        if (p.binding) bindings[String(p.code)] = p.binding; else delete bindings[String(p.code)];
        return reply(cb, { returnValue: true, bindings: bindings });
      case 'listApps': return reply(cb, { returnValue: true, apps: apps });
      case 'readImage': // desktop preview: put a copy at app/remotes/tv/<file name> (git-ignored)
        return reply(cb, { returnValue: true, dataUrl: 'remotes/tv/' + p.path.split('/').pop() });
      case 'getLearned': return reply(cb, { returnValue: true, learned: learned });
      case 'learn':
        learned[p.remote] = learned[p.remote] || {};
        learned[p.remote][p.button] = p.code;
        return reply(cb, { returnValue: true, learned: learned });
    }
    reply(cb, { returnValue: false, errorText: 'mock: unknown ' + uri });
  };
  Bridge.prototype.cancel = function () { if (this.onservicecallback === captureCb) captureCb = null; };
  window.PalmServiceBridge = Bridge;
  window.__mock = {
    press: function (code) {
      if (captureCb) captureCb(JSON.stringify({ returnValue: true, subscribed: true, press: { code: code } }));
    },
    bindings: function () { return bindings; },
    holds: function () { return holds; },
    claims: function () { return claims; }
  };
})();

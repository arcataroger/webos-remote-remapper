# Findings and decisions

A running log of what we learned building Remote Remapper on a rooted LG webOS
TV (LG OLED65G5, webOS 11.2 / "webOS 25", Homebrew Channel, Magic Remote
MR25GA). It records the non-obvious things, so the next person (or agent)
doesn't have to dig through the webOS stack again. Small details you can
rediscover quickly are left out. **Add to it** when you learn something that
cost real time, and give it a date.

Voice-specific findings (the remote's microphone, Gemini Live, the JustWatch
catalog) are in Voice Search's
[docs/FINDINGS.md](https://github.com/arcataroger/webos-voice-search/blob/main/docs/FINDINGS.md).

## Decisions

| # | Date | Decision | Why |
|---|---|---|---|
| D1 | 2026-12 | Build on LG Input Hook's `keybinds.json`, not a hook of our own. | It already hooks LG's input service and restarts at boot through Homebrew Channel; saved bindings persist for free. Reviewed 2026-12-07, see F1: no better API exists. |
| D2 | 2026-12 | Ship no LG artwork: the remote picture is read from the TV's user-guide app at run time, and icons are rendered from it at deploy time. | So the repo can be public. |
| D3 | 2026-12 | Power and Back are never captured. | So the TV can always be turned off and the app always closed. |
| D4 | 2026-12 | Fail safe: capture mode restores the real bindings on every exit path (close, background, dropped subscription, missed pings, service restart, boot, stray press). | If the app dies mid-capture, the remote would otherwise stay dead. |
| D5 | 2026-12-07 | A plugin hook lets another app take a whole button (`plugins/*.json`, `claims.json`). | Voice Search needs push-to-talk on a button without the remapper knowing about voice. |
| D6 | 2026-12-09 | Public (MIT), app id `io.github.arcataroger.remoteremapper` (was `local.remoteremapper`), published through this project's own Homebrew Channel repository on GitHub Pages (`tools/release.mjs`, `.github/workflows/release.yml`), like Wheel Forwarder. | webosbrew's central repository rejects apps made primarily by AI; the Homebrew Channel takes extra repository URLs. Data stays in `~/.config/remapper`, so the rename kept every binding. |
| D7 | 2026-12-09 | Self-elevation through `luna://org.webosbrew.hbchannel.service/elevateService` and the service's `quit`, instead of running `elevate-service` and `pkill` through the channel's `exec`. | The channel's documented method; the same as the other apps. Every install or update leaves the service without root until the app is opened once. |

## Findings

### F1. LG Input Hook (`org.webosbrew.inputhook`)
- **Bindings:** `/home/root/.config/lginputhook/keybinds.json`. Actions are
  `ignore`, `launch`, `replace` and `exec`.
- **Log:** the hook writes every press and release to
  `/tmp/lginput-hook-lginput2.log` (`state=1/0 uinput_code=N`), including
  keys bound to `ignore`. That makes it a reliable way to watch any button
  without the TV acting on it. Holds and plugins are built on this.
- **Reloading (2026-12-07):** the hook polls `keybinds.json`'s modification
  time (`std::filesystem::last_write_time` plus a sleep of whole seconds) and
  reloads when it changes, **compared to the whole second**. A second change in
  the same second is missed, and the hook stays on the old bindings. That bit
  us: entering capture writes the saved real file and the capture file a few
  ms apart, so a restore (moving the saved file back) can carry the same
  second, and the hook kept the capture bindings. Home, Back and volume then did
  nothing inside apps, while arrows and OK still worked. **Every change to the
  file must land on a new second** (`newSecond()` in `service.js`, and `touch`
  in `restore.sh`). To force a reload by hand, `touch` the file. The log line is
  `Keybinds reloaded due to config file change`.
- **No press-or-hold distinction:** it can't tell a press from a hold, so a
  hold action is timed from the log (`keyd.py`).
- **Why not something else (reviewed 2026-12-07):**
  - *Official APIs:* webOS has none for remapping keys across the whole TV;
    apps only get keys while they're in front. LG's internal key-routing
    service ("keyfilters") is private.
  - *Our own evdev reader:* grabbing the remote's device (`EVIOCGRAB`) means
    re-sending every key we don't handle, and the TV ignores new uinput
    devices. A crash while holding the grab leaves the remote dead.
  - *The Bluetooth level:* hidraw also carries the pointer, wheel and mic, so
    it would mean re-implementing the Magic Remote.
  - *How the hook works and its risk:* it runs inside `lginput2` (LG's input
    daemon), before routing, which is why blocking and swapping are safe.
    The risk is webOS updates changing `lginput2`: bindings would stop until
    the hook is updated, but the remote would keep working normally.
  - *Its log:* `/tmp/lginput-hook-lginput2.log` grows about 11 KB per hour of
    use, in RAM, cleared at boot. If the hook ever gains a direct event
    stream, use it instead of polling the log.
- **Learning a code:** `tail -f` the log and press the button.
- **MR25GA codes found by hand:** help 1124, dashboard 1023, guide 362, AI
  (mic) button 428, numbers 994.
- **Common key codes:**

  | Key | Code |
  |---|---|
  | Play | 207 |
  | Pause | 119 |
  | Stop | 128 |
  | Rewind | 168 |
  | Fast-forward | 208 |
  | Skip back | 813 |
  | Skip ahead | 814 |
  | Back | 412 |
  | Home | 773 |
  | Settings | 139 |
  | Subtitles | 799 |
  | Audio track | 798 |
  | Sleep | 795 |
  | Recent apps | 1008 |
  | Red, Green, Yellow, Blue | 398–401 |
  | Digits 0–9 | 2–11 |

### F2. Sending keys as if from the remote
- **What works:** write `input_event` structs into the existing "LGE RCU"
  `/dev/input/eventN` device (`struct.pack('llHHi', ...)`, 32-bit layout). The
  TV treats them as real remote keys:
  - every code works;
  - a held key triggers LG's own hold action;
  - they skip LG Input Hook, so they can't loop back into a binding.

  See `keyd.py press CODE [HOLD_MS]`.
- **What doesn't:**
  - `networkinput/test/sendKeyCode` accepts only a short list of codes.
  - `sendLongKeyEvent` answers "invalid key".
  - A new uinput device is ignored by the TV.

### F3. Homebrew Channel services and boot
- **Root:** `.../org.webosbrew.hbchannel.service/elevate-service <service id>`
  gives a service root. It survives reinstalls until the service files change.
  Judge success by asking the service (`status` → `root: true`), not by the
  elevate command's output.
- **Boot:** scripts in `/var/lib/webosbrew/init.d/` run at boot. We use them to
  restore capture and to start daemons.
- **Installing without the SDK:** `luna://com.webos.appInstallService/dev/install`
  `{"id","ipkUrl":"/tmp/x.ipk"}`. It returns before the install is done, so
  poll the installed `appinfo.json`'s modification time (see `deploy.sh`).
  `build.mjs` builds the IPK itself (ar plus ustar tgz).

### F4. Shell pitfalls on the TV
- **`luna-send` reads its input.** In `ssh lgtv 'sh -s' < script` or any piped
  script, it swallows the rest of the script and prints nothing (exit code 0),
  which looks like a hung service. **Always add `</dev/null`** to `luna-send`
  in scripts. This cost us a needless TV restart.
- **`pkill -f pattern` can kill itself.** The pattern also appears in the
  calling shell's own command line, so the ssh shell gets killed. Anchor the
  pattern (`pkill -f '^io\.github\.arcataroger\.remoteremapper\.service'`) and run kill and start
  in separate ssh calls.
- **High load is normal:** a load average around 16–18 with the CPU 90% idle is
  this TV's baseline. Don't chase it.
- **Read-only filesystems:** `/`, `/usr`, `/etc` show 100% full because they
  are read-only images. `/var` and `/home/root` are where writable data goes.

### F5. Overlays and screens
- **Overlay windows:** a web app with `"transparent": true`,
  `"defaultWindowType": "overlay"` and `"noSplashOnLaunch": true` floats above
  any app. QML via `systemUIManager/launch` (Home+'s method) crashed the TV on
  webOS 25; `experiments/qml-overlay` is kept only as a warning.
- **Settings is an overlay too,** so `getForegroundAppInfo` doesn't show it when
  it's open. Don't use that to check whether Settings opened.
- **Screenshots** of `DISPLAY` don't include overlays.
- **Home+ caches app icons in memory.** After changing an icon, bump the app
  version, rename the icon files and restart Home+.

### F6. Settings, sound and picture
- **Energy-saving level** (Channel Up/Down action): set through
  `com.webos.settingsservice`. Every change shows LG's "may affect energy
  consumption" toast. Turning off notifications for the change
  (`com.webos.notification` disable, then enable) hides it. A watcher re-enables
  them a second after the last press, so a crash can't leave notifications
  off, and presses are serialized so quick presses each move one step. See
  `actions/energy-saving.sh`.
- **Volume through a Sonos Arc on HDMI ARC:**
  - Work: `com.webos.audio/volumeUp` and `volumeDown` (one step each) and
    `setMuted` (shows LG's overlay and the Sonos light).
  - Doesn't reach the Sonos: `setVolume`.
  - `getVolume` returns `volume` and `muteStatus`.
- **HDMI-CEC:** commands go to the device on the HDMI input on screen. See
  `actions/hdmi-device.sh`.

### F7. The remote's picture
- **Where:** LG's Magic Remote pictures ship in the user guide app:
  `/usr/palm/applications/com.webos.app.tvuserguide/contents/images/mr*.png`
  (`mr25_global.png` for the MR25).
- **How it's read:** the service reads it at run time (`readImage`, only
  pictures under `/usr/palm/applications/`), so the repo ships none.

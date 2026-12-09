# Remote Remapper

Choose what each button on your LG Magic Remote does. A webOS app for rooted LG TVs: it shows a
picture of your remote; press a button and pick what it should do, for a press and, if you
like, a different action for a hold.

![The app](docs/images/home.jpg)

> **Tested only on** an LG OLED65G5 (webOS 11.2) with the Magic Remote MR25GA. Other remotes can
> be added as profiles; see [Adding a remote](#adding-a-remote-for-agents).

> **Made with AI.** This project was written largely by an AI coding agent (Claude) and tested
> on the author's own TV. Review it before trusting it with yours.

It's built on [LG Input Hook] (`org.webosbrew.inputhook`), which does the real work and must be
installed first. The repository contains no LG artwork: the picture of the remote is read from
the TV's own user guide at run time.

While the app is open, every remappable button is captured (it does nothing except select
itself in the app). **Power** and **Back** always keep their normal job; the **arrows**, **OK**
and the pointer drive the app. If the app closes or crashes, your real bindings come back.

![Choosing what a button does](docs/images/button.jpg)

## What a button can do

Each button gets an action for a **press** and, optionally, a different one
for a **hold** (half a second):

- Normal, or Do nothing
- Open an app, or Switch to an input
- Act like another button: Home, Settings, Back, Exit, Recent apps, Mute,
  Volume, Channel, Play, Pause, Stop, Rewind, Fast-forward, Skip back/ahead,
  the Red/Green/Yellow/Blue keys, Info, Subtitles, Audio track, Sleep timer,
  Numbers 0-9 (hold a number for LG's Quick Access shortcut)
- Flip to the last input and back
- Sound: soundbar (HDMI ARC) / Bluetooth headphones
- Control the HDMI device on screen over HDMI-CEC: disc menu, info, skip
  back 10 s, skip ahead 30 s, device home
- Open a Settings page (Picture, Sound, General, System, Network, Support), or
  Quick Settings
- Energy saving brighter / dimmer (without LG's "may affect energy
  consumption" message), screen off / on, close the app on screen

## Install

You need a **rooted** LG webOS TV with the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel),
and **[LG Input Hook]** installed from the Homebrew Channel's own list.

**From this project's own Homebrew repository** (recommended, so you get updates):

1. In the Homebrew Channel: **Settings → Repositories → Add repository**, and enter
   `https://arcataroger.github.io/webos-remote-remapper/apps.json`
2. Find **Remote Remapper** in the app list and install it.
3. Open it once. It asks the Homebrew Channel for root access for its service, then shows your
   remote. Open it again after each update, so the service gets root back.

**Or by hand:** download the `.ipk` from [Releases](https://github.com/arcataroger/webos-remote-remapper/releases)
and install it with [webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop),
`ares-install`, or over SSH (`luna-send -n 1 luna://com.webos.appInstallService/dev/install
'{"id":"io.github.arcataroger.remoteremapper","ipkUrl":"/tmp/<file>.ipk","subscribe":false}'
</dev/null`), then open the app once as above.

## Develop

```sh
./deploy.sh [ssh-host] # builds dist/*.ipk, installs it over SSH (default host alias: lgtv), elevates the service
node build.mjs         # just build the IPK
```

App icons: `deploy.sh` copies LG's MR25 picture from the TV to `build/tv/` and runs
`node tools/make-icons.mjs` (needs Playwright) to render `build/icons/`. `build.mjs` packages
those if present, else the neutral icons in `assets/` (`node tools/make-icons.mjs --default`
regenerates them). Released builds use the neutral icons.

Desktop preview: open `app/index.html` in Chromium with `--allow-file-access-from-files`;
`app/dev-mock.js` stands in for the TV (`__mock.press(1037)` simulates a remote button). For the
remote's picture, copy it from the TV to `app/remotes/tv/mr25_global.png` (git-ignored); without
it the preview shows the drawn remote. The mock is not packaged.

Releases: push a tag `vX.Y.Z` matching `app/appinfo.json`'s version; the GitHub workflow builds
the IPK, attaches it and its manifest to a release, and publishes the Homebrew repository to
GitHub Pages. **Before changing anything, read [docs/FINDINGS.md](docs/FINDINGS.md).**

## How it works

- `service/service.js` (root): on `startCapture` it saves LG Input Hook's
  `keybinds.json` as `~/.config/remapper/keybinds.real.json` and binds each
  remappable button to `capture-key.sh`. Presses are read from LG Input Hook's
  log (`/tmp/lginput-hook-*.log`). Edits go into the saved real file.
- The real bindings come back when: the app closes or goes to the background;
  its subscription drops; it stops pinging (8 s); the service restarts; the TV
  boots (`/var/lib/webosbrew/init.d/remoteremapper`); or a captured button is
  pressed while the app isn't on screen (`capture-key.sh`).
- Action scripts are copied to `~/.config/remapper/actions/` so bindings keep
  working if the app is removed.
- **Holds:** LG Input Hook can't tell a press from a hold, so a button with a
  hold action is bound to `ignore` there and `keyd.py` (Python, started at
  boot and whenever holds change, exits when there are none) handles it. It
  reads the hook's log, which records every press and release even for
  ignored keys, times each press, and runs the press or hold action from
  `~/.config/remapper/holds.json`.
- **Sending keys:** `keyd.py press CODE [HOLD_MS]` writes input events into
  LG's "LGE RCU" input device (`/dev/input/eventN`). The TV takes them as remote
  keys, every key code works, a held key triggers LG's own hold action, and
  they skip LG Input Hook, so they can't loop back. (LG's network-input service,
  `luna://com.webos.service.networkinput/test/sendKeyCode`, also skips the hook
  but only accepts a short list of key codes; a new uinput device is ignored by
  the TV.)
- Saved bindings live in LG Input Hook's own `keybinds.json`, so they persist
  across restarts the same way LG Input Hook's do: its Homebrew Channel boot
  script restarts the hook, which reloads the file.
- The app lists only buttons on the selected remote. Bindings for other codes
  (made by another app, or for another remote) are kept but not shown.

## Adding a remote (for agents)

The app is modular per remote: each model is a JSON profile, and the code takes everything
from it. An agent with root SSH access to a TV and the remote in hand can add one:

1. Read [docs/FINDINGS.md](docs/FINDINGS.md) first (LG Input Hook, key codes, sending keys).
2. Find the remote's button codes: `tail -f /tmp/lginput-hook-lginput2.log` on the TV and
   press each button (`uinput_code`). Unknown ones can also be learned in the app later.
3. Look for a picture of it in the TV's user guide app (below); otherwise draw its outline
   and buttons in the profile.
4. Write the profile as described below, preview it in a desktop browser with
   `app/dev-mock.js`, then install with `./deploy.sh` and check every button on the TV.
5. Record what you learned in `docs/FINDINGS.md`, and list the remote as tested in this README
   only after a person has confirmed it.

The profile format:


Add `app/remotes/<id>.json` and list it in `app/remotes/index.json`.

- `image` (optional): a picture of the remote; the buttons become invisible
  hotspots over it, in the image's pixel units. `image.tvPath` is a file that
  ships with the TV, read by the service at run time (only pictures under
  `/usr/palm/applications/`); `image.file` is a file next to the profile. LG's
  Magic Remote pictures are in the user guide app:
  `/usr/palm/applications/com.webos.app.tvuserguide/contents/images/mr*.png`.
  If the picture can't be read, the remote is drawn from `body`, the button
  shapes and their `icon`s.
- `viewBox`, `body`: the outline, in your own units.
- `buttons[]`: `id`, `label`, `code` (LG Input Hook's key code, or `null` if
  unknown), `role` (`fixed` = never captured or changed, `nav` = drives the app,
  omitted = remappable), and a shape: `circle` (`cx cy r`), `rect`
  (`x y w h r`, optional `corners`: top/bottom/left/right) or `arc`
  (`cx cy r1 r2 a0 a1`, degrees clockwise from 3 o'clock). Draw with `icon`
  (see `ICONS` in `app.js`) or `text` (+ `textColor`, `textSize`, `textWeight`).
- `probeCodes[]`: extra codes to capture so buttons with unknown codes can be
  learned without doing their normal job.
- `decorations[]`: `text` labels and the microphone `dots`.

Buttons with `code: null` can be taught in the app: press the button and pick it
on the picture. Learned codes are stored in `~/.config/remapper/learned.json`.

To find codes by hand: `ssh lgtv 'tail -f /tmp/lginput-hook-lginput2.log'` and
press buttons; the `uinput_code` is the code.

## Plugins: giving a button to another app

Another app can take over a button entirely (for example push-to-talk voice
search). It registers by writing a manifest:

```json
/home/root/.config/remapper/plugins/<id>.json
{ "id": "io.github.arcataroger.voicesearch", "name": "Voice Search",
  "action": "Push to talk", "description": "Hold to talk, let go to search" }
```

Remote Remapper then offers **Give to an app** in a button's menu. Choosing a
plugin binds the button to `ignore` in LG Input Hook (so the TV does nothing
with it) and records the claim in `/home/root/.config/remapper/claims.json`:
`{"428": {"plugin": "io.github.arcataroger.voicesearch"}}`. The plugin reads its claims (and
watches the file for changes) and follows the button itself in LG Input Hook's
key log, which logs every press and release, ignored keys included. Picking any
other action for the button takes it back. While Remote Remapper is open
(`/home/root/.config/remapper/capturing` exists), plugins should leave the keys
alone.

## Related projects

- [LG Input Hook] (`org.webosbrew.inputhook`): required; install it from the Homebrew Channel.
- [Voice Search](https://github.com/arcataroger/webos-voice-search): push-to-talk voice search and
  assistant on the remote's AI button, through this app's plugin hook.
- [Wheel Forwarder](https://github.com/arcataroger/webos-usb-forwarder): use a racing wheel plugged
  into the TV on your PC, for game streaming with Moonlight.
- [webOS Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel).

## Credits and license

MIT (see [LICENSE](LICENSE)). LG and Magic Remote are trademarks of LG Electronics; this project
is not affiliated with LG.


- **[LG Input Hook]** by Simon34545 (`org.webosbrew.inputhook`) does the real
  work: it hooks LG's input service, runs the bindings in `keybinds.json` and
  logs every key press. Remote Remapper is a front end for it, and its key code
  lists ([IR remote buttons](https://gist.github.com/Simon34545/31c528bfe8540880936fc4c580723a02),
  [all key codes](https://gist.github.com/Simon34545/fc5c91e0456789dd7a56a947c1148939))
  were the starting point for this remote's codes.
- [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel)
  (webosbrew) installs the app and gives its service root (`elevateService`).

[LG Input Hook]: https://github.com/Simon34545/lginputhook

#!/bin/sh
# Bound to every remappable button while Remote Remapper is open, so the
# button does nothing. The app learns about the press from LG Input Hook's log.
# Failsafe: if Remote Remapper is not on screen, put the real bindings back.
fg=$(luna-send -n 1 luna://com.webos.applicationManager/getForegroundAppInfo '{}' </dev/null 2>/dev/null)
case "$fg" in
  *'"appId":"io.github.arcataroger.remoteremapper"'*) exit 0 ;;
esac
exec sh /home/root/.config/remapper/restore.sh

#!/bin/sh
# Close the app that's on screen (for a stuck app). Never the home screen or inputs.
L=luna://com.webos.applicationManager
fg=$(luna-send -n 1 $L/getForegroundAppInfo '{}' </dev/null 2>/dev/null | sed -n 's/.*"appId": *"\([^"]*\)".*/\1/p')
case "$fg" in
  ''|com.github.pbalazaar.homeplus|com.webos.app.home|com.webos.app.hdmi*|com.webos.app.livetv|io.github.arcataroger.remoteremapper) exit 0 ;;
esac
exec luna-send -n 1 $L/closeByAppId "{\"id\":\"$fg\"}" </dev/null >/dev/null 2>&1

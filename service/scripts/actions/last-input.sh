#!/bin/sh
# Flip between what's on screen and the last HDMI input.
# On an input: go back to the app you came from. In an app: remember it, go to the last input.
D=/home/root/.config/remapper
L=luna://com.webos.applicationManager
fg=$(luna-send -n 1 $L/getForegroundAppInfo '{}' </dev/null 2>/dev/null | sed -n 's/.*"appId": *"\([^"]*\)".*/\1/p')
case "$fg" in
  com.webos.app.hdmi*|com.webos.app.livetv)
    app=$(cat $D/last-app 2>/dev/null)
    if [ -n "$app" ]; then
      luna-send -n 1 $L/launch "{\"id\":\"$app\"}" </dev/null >/dev/null 2>&1
    else
      sh $D/actions/press-key.sh 773   # no app remembered: Home
    fi ;;
  *)
    [ -n "$fg" ] && echo "$fg" > $D/last-app
    id=$(luna-send -n 1 luna://com.webos.service.eim/getLastInput '{}' </dev/null 2>/dev/null | sed -n 's/.*"lastSourceAppId": *"\([^"]*\)".*/\1/p')
    [ -n "$id" ] || id=com.webos.app.hdmi1
    luna-send -n 1 $L/launch "{\"id\":\"$id\"}" </dev/null >/dev/null 2>&1 ;;
esac

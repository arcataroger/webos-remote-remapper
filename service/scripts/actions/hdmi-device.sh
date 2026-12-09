#!/bin/sh
# Send a control (over HDMI-CEC / SIMPLINK) to the device on the HDMI input that's on screen.
# Usage: hdmi-device.sh <key>, e.g. webOS_CECPDiscMenu, webOS_CECPInfoMenu,
#        webOS_CECPSkipBackTen, webOS_CECPSkipFowardThirty (LG's spelling), webOS_CECPMediaHome
fg=$(luna-send -n 1 luna://com.webos.applicationManager/getForegroundAppInfo '{}' </dev/null 2>/dev/null | sed -n 's/.*"appId": *"\([^"]*\)".*/\1/p')
case "$fg" in
  com.webos.app.hdmi[0-9]) n=${fg#com.webos.app.hdmi} ;;
  *) exit 0 ;;   # not on an HDMI input: nothing to control
esac
exec luna-send -n 1 luna://com.webos.service.universalcontrolmanager/sendCommand "{\"connectedInput\":\"HDMI_$n\",\"type\":\"key\",\"key\":\"$1\"}" </dev/null >/dev/null 2>&1

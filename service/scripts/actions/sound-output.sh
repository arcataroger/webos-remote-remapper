#!/bin/sh
# Switch the sound between the HDMI ARC/eARC device (a soundbar) and Bluetooth
# headphones (the first paired Bluetooth audio device). Shows where it went.
A=luna://com.webos.service.apiadapter/audio
cur=$(luna-send -n 1 $A/getSoundOutput '{}' </dev/null 2>/dev/null | sed -n 's/.*"soundOutput": *"\([^"]*\)".*/\1/p')
toast() { luna-send -n 1 luna://com.webos.notification/createToast "{\"sourceId\":\"io.github.arcataroger.remoteremapper\",\"message\":\"$1\",\"noaction\":true}" </dev/null >/dev/null 2>&1; }
if [ "$cur" = bt_audio ]; then
  luna-send -n 1 $A/changeSoundOutput '{"output":"external_arc"}' </dev/null >/dev/null 2>&1
  toast "Sound: soundbar (HDMI ARC)"
else
  info=$(luna-send -n 1 luna://com.webos.service.btaudiosrc/getPairedDevices '{}' </dev/null 2>/dev/null)
  addr=$(echo "$info" | sed -n 's/.*"address": *"\([0-9a-fA-F:]*\)".*/\1/p' | head -1)
  name=$(echo "$info" | sed -n 's/.*"name": *"\([^"]*\)".*/\1/p' | head -1)
  if [ -z "$addr" ]; then toast "No Bluetooth headphones are paired"; exit 0; fi
  luna-send -n 1 luna://com.webos.service.btaudiosrc/connect "{\"address\":\"$addr\"}" </dev/null >/dev/null 2>&1
  luna-send -n 1 $A/changeSoundOutput '{"output":"bt_audio"}' </dev/null >/dev/null 2>&1
  toast "Sound: ${name:-Bluetooth}"
fi

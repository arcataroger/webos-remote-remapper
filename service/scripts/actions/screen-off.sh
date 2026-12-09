#!/bin/sh
# Turn the screen off (sound keeps playing); press again to turn it back on.
P=luna://com.webos.service.tvpower/power
if luna-send -n 1 $P/getPowerState '{}' </dev/null 2>/dev/null | grep -qi 'screen off'; then
  luna-send -n 1 $P/turnOnScreen '{}' </dev/null >/dev/null 2>&1
else
  luna-send -n 1 $P/turnOffScreen '{}' </dev/null >/dev/null 2>&1
fi

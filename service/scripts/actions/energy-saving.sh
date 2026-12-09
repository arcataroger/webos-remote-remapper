#!/bin/sh
# Channel Up/Down on the remote, run by LG Input Hook: step the Energy Saving level.
# up = brighter (less saving), down = dimmer (more saving). Ladder: max < med < min < off.
# "auto" is outside the ladder: up from auto goes to off, down goes to min.
#
# The picture controller shows "Current option change may affect energy consumption."
# on every change, so each press blocks toasts first. A single background watcher
# checks every second and allows toasts again once a full second has passed since
# the last press. It keeps running until that has happened, then exits.
S=luna://com.webos.settingsservice
N=luna://com.webos.notification
STAMP=/tmp/energy-saving.last
PIDF=/tmp/energy-saving.watch.pid
now() { sed "s/ .*//; s/\.//" /proc/uptime; }   # uptime in hundredths of a second

if [ "$1" = watch ]; then
  while :; do
    sleep 1
    last=$(cat $STAMP 2>/dev/null); [ -n "$last" ] || last=0
    if [ $(( $(now) - last )) -ge 100 ]; then
      luna-send -n 1 $N/enable "{}" </dev/null >/dev/null 2>&1
      # A press that arrived during the enable has blocked toasts again: keep watching.
      [ "$(cat $STAMP 2>/dev/null)" = "$last" ] || [ "$last" = 0 ] && break
    fi
  done
  rm -f $PIDF
  exit 0
fi

# One press at a time, so quick presses each move one step instead of racing.
LOCK=/tmp/energy-saving.lock
i=0
until mkdir $LOCK 2>/dev/null; do
  i=$((i+1)); [ $i -gt 30 ] && break   # a lock held over 3 s is stale: go ahead
  usleep 100000
done
trap "rmdir $LOCK 2>/dev/null" EXIT

cur=$(luna-send -n 1 $S/getSystemSettings "{\"category\":\"picture\",\"keys\":[\"energySaving\"]}" </dev/null 2>/dev/null | sed -n "s/.*\"energySaving\" *: *\"\([a-z_]*\)\".*/\1/p")
case "$1:$cur" in
  up:max) new=med ;;
  up:med) new=min ;;
  up:min|up:auto|up:off) new=off ;;
  down:off|down:auto) new=min ;;
  down:min) new=med ;;
  down:med|down:max) new=max ;;
  *) exit 1 ;;
esac
[ "$new" = "$cur" ] && exit 0

now > $STAMP
luna-send -n 1 $N/disable "{}" </dev/null >/dev/null 2>&1
luna-send -n 1 $S/setSystemSettings "{\"category\":\"picture\",\"settings\":{\"energySaving\":\"$new\"}}" </dev/null >/dev/null 2>&1
now > $STAMP

# Start the watcher unless one is already running.
if ! { [ -f $PIDF ] && kill -0 "$(cat $PIDF)" 2>/dev/null; }; then
  setsid sh "$0" watch </dev/null >/dev/null 2>&1 &
  echo $! > $PIDF
fi

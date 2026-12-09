#!/bin/sh
# Put back the real key bindings saved when Remote Remapper started capturing.
D=/home/root/.config/remapper
K=/home/root/.config/lginputhook/keybinds.json
if [ -f $D/keybinds.real.json ]; then
  old=$(stat -c %Y $K 2>/dev/null)
  mv -f $D/keybinds.real.json $K
  # LG Input Hook only notices a change of modification time to the whole second
  # (FINDINGS F1): make sure the restored file's time is in a new second.
  touch $K
  [ "$(stat -c %Y $K)" = "$old" ] && { sleep 1; touch $K; }
fi
rm -f $D/capturing

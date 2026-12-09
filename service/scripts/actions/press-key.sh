#!/bin/sh
# Send one remote key as if pressed (skips LG Input Hook's bindings). Usage: press-key.sh CODE [HOLD_MS]
exec python3 /home/root/.config/remapper/keyd.py press "$@"

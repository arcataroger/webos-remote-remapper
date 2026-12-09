#!/bin/sh
# Open a page of the TV's Settings: picture, sound, general, system, network, support.
exec luna-send -n 1 luna://com.webos.applicationManager/launch "{\"id\":\"com.palm.app.settings\",\"params\":{\"target\":\"${1:-picture}\"}}" </dev/null >/dev/null 2>&1

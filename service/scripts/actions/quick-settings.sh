#!/bin/sh
# Open LG's Quick Settings panel.
exec luna-send -n 1 luna://com.webos.service.systemUIManager/launch '{"appId":"com.webos.app.quicksettings"}' </dev/null >/dev/null 2>&1

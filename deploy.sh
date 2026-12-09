#!/bin/sh
# Build the IPK, install it on the TV over SSH, and give the service root.
# Usage: ./deploy.sh [ssh-host]   (default: lgtv)
set -e
HOST=${1:-lgtv}
cd "$(dirname "$0")"
# App icons from the TV's own picture of the remote (LG's artwork stays out of
# the repo). Needs Playwright; without it the neutral icons in assets/ are used.
mkdir -p build/tv
if ssh -o BatchMode=yes "$HOST" 'cat /usr/palm/applications/com.webos.app.tvuserguide/contents/images/mr25_global.png' > build/tv/mr25_global.png 2>/dev/null    && [ -s build/tv/mr25_global.png ]; then
  node tools/make-icons.mjs build/tv/mr25_global.png >/dev/null 2>&1 || echo "Couldn't render icons (is Playwright installed?): using the neutral ones"
else
  echo "LG's remote picture isn't on $HOST: using the neutral icons"
fi
OUT=$(node build.mjs | tail -1 | sed 's/  (.*//')
IPK=$(basename "$OUT")
echo "Installing $IPK on $HOST"
ssh -o BatchMode=yes "$HOST" "cat > /tmp/$IPK" < "$OUT"
# Note: no pkill -f with a pattern that also appears in this command line,
# or the remote shell kills itself.
ssh -o BatchMode=yes "$HOST" "
  A=/media/developer/apps/usr/palm/applications/io.github.arcataroger.remoteremapper/appinfo.json
  before=\$(stat -c %Y \$A 2>/dev/null || echo 0)
  luna-send -n 1 luna://com.webos.appInstallService/dev/install '{\"id\":\"io.github.arcataroger.remoteremapper\",\"ipkUrl\":\"/tmp/$IPK\",\"subscribe\":false}' </dev/null >/dev/null
  i=0
  while [ \$i -lt 60 ]; do
    now=\$(stat -c %Y \$A 2>/dev/null || echo 0)
    [ \"\$now\" != \"\$before\" ] && [ \"\$now\" != 0 ] && break
    sleep 1; i=\$((i+1))
  done
  [ \$i -lt 60 ] && echo installed || { echo 'install timed out'; exit 1; }
  sleep 3
  rm -f /tmp/$IPK
  /media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/elevate-service io.github.arcataroger.remoteremapper.service >/dev/null 2>&1 && echo 'service elevated'
  pkill -f '^io\\.github\\.arcataroger\\.remoteremapper\\.service' || true
" 2>&1 | grep -v -E 'post-quantum|store now|openssh.com'

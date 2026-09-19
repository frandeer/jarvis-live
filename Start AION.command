#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  print 'Node.js 20 or later is required. Install it, then reopen this launcher.'
  read '?Press Return to close.'
  exit 1
fi
if [[ ! -d node_modules/three ]]; then
  npm ci
fi
if [[ ! -x 'native-build/AION Audio Bridge.app/Contents/MacOS/AIONAudioBridge' || ! -x 'native-build/AION Mini.app/Contents/MacOS/AIONMini' ]]; then
  if ! xcrun --find swiftc >/dev/null 2>&1; then
    print 'Xcode command-line tools are required to build the Mac audio bridge.'
    read '?Press Return to close.'
    exit 1
  fi
  npm run build:bridge
fi
export AION_OPEN_BROWSER=1
exec node server.mjs

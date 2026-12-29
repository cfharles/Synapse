#!/bin/zsh
set -eu
cd "${0:A:h}/mobile"
export EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1
if ! command -v npm > /dev/null; then
  echo 'Install Node.js 24 LTS from https://nodejs.org, then open this launcher again.'
  exit 1
fi
echo 'Synapse • phone preview'
echo 'Use a trusted Wi-Fi network shared by this Mac and your phone.'
echo 'Install Expo Go on your phone. Leave this window open while testing.'
echo 'Press Control-C to stop the development server.'
echo
if [[ ! -x ./node_modules/.bin/expo ]]; then
  npm ci --ignore-scripts --no-fund --no-audit
fi
read "device?Press Return for iPhone, or type a for Android. "
if [[ "$device" != [aA] ]]; then
  echo 'Use the same Expo account on this Mac and in Expo Go on the iPhone.'
  echo 'If you need a free Expo account, visit https://expo.dev/signup'
  if ! ./node_modules/.bin/expo whoami; then
    ./node_modules/.bin/expo login
  fi
  echo 'Scan the QR code with the iPhone Camera.'
else
  echo 'Scan the QR code in Expo Go.'
fi
exec ./node_modules/.bin/expo start --go --lan

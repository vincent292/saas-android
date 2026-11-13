#!/usr/bin/env bash
# Expo Constants manifest generation with every filesystem path quoted.
set -euo pipefail

PROJECT_ROOT="${PROJECT_ROOT:-"$PODS_ROOT/../.."}"
NODE_BINARY="$(command -v node)"
if [[ -f "$PODS_ROOT/../.xcode.env" ]]; then source "$PODS_ROOT/../.xcode.env"; fi
if [[ -f "$PODS_ROOT/../.xcode.env.local" ]]; then source "$PODS_ROOT/../.xcode.env.local"; fi
cd "$PROJECT_ROOT"
CONSTANTS_DIR="$("$NODE_BINARY" --print "require('path').dirname(require.resolve('expo-constants/package.json'))")"
case "${BUNDLE_FORMAT:-shallow}" in
  shallow) RESOURCE_DEST="$CONFIGURATION_BUILD_DIR/EXConstants.bundle" ;;
  deep) RESOURCE_DEST="$CONFIGURATION_BUILD_DIR/EXConstants.bundle/Contents/Resources" ;;
  *) echo 'Unsupported Expo Constants bundle format' >&2; exit 1 ;;
esac
mkdir -p "$RESOURCE_DEST"
"$NODE_BINARY" "$CONSTANTS_DIR/scripts/getAppConfig.js" "$PROJECT_ROOT" "$RESOURCE_DEST"

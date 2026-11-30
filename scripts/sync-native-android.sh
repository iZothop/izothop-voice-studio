#!/usr/bin/env bash
set -euo pipefail
# Copy Java, resources and the manifest from native/android into a Capacitor
# Android project (default: ../android next to this repo, or $ANDROID_DIR).
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -z "${ANDROID_DIR:-}" ]; then
  if [ -d "$ROOT/android/app/src/main" ]; then
    ANDROID_DIR="$ROOT/android"
  else
    ANDROID_DIR="$ROOT/../android"
  fi
fi
SRC="$ROOT/native/android"
DEST="$ANDROID_DIR/app/src/main"
if [ ! -d "$SRC" ]; then
  echo "missing $SRC" >&2
  exit 1
fi
if [ ! -d "$DEST" ]; then
  echo "missing $DEST — run npx cap add android first" >&2
  exit 1
fi
mkdir -p "$DEST/java" "$DEST/res"
if [ -d "$SRC/ru" ]; then
  rm -rf "$DEST/java/ru/izothop/sonara"
  mkdir -p "$DEST/java/ru/izothop"
  cp -a "$SRC/ru/izothop/sonara" "$DEST/java/ru/izothop/sonara"
fi
if [ -d "$SRC/res" ]; then
  cp -a "$SRC/res/." "$DEST/res/"
fi
if [ -f "$SRC/AndroidManifest.xml" ]; then
  cp -f "$SRC/AndroidManifest.xml" "$DEST/AndroidManifest.xml"
fi
# Optional extra drawables at the native root
for f in ic_stat_sonara.xml; do
  if [ -f "$SRC/$f" ]; then
    mkdir -p "$DEST/res/drawable"
    cp -f "$SRC/$f" "$DEST/res/drawable/$f"
  fi
done
echo "native android synced -> $DEST"

#!/usr/bin/env bash
set -euo pipefail
# usage: build-apk.sh <versionCode> <versionName> <output.apk>
# This repository only produces a release APK with no baked-in URL or token.
CODE="${1:?versionCode}"
NAME="${2:?versionName}"
OUT="${3:?output apk path}"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$SCRIPT_DIR/.." && pwd)"
# Box layout: git repo in src/, Capacitor Android project one level up.
# Published repo: this tree is the project root and contains android/.
if [ -d "$REPO/../android" ] && [ ! -d "$REPO/android" ]; then
  ROOT="$(cd "$REPO/.." && pwd)"
  SRC="$REPO"
else
  ROOT="$REPO"
  SRC="$REPO"
fi
ANDROID_DIR="${ANDROID_DIR:-$ROOT/android}"
GRADLE="$ANDROID_DIR/app/build.gradle"

if [ -f /home/box/tools/env.sh ]; then
  # shellcheck source=/dev/null
  source /home/box/tools/env.sh
  export JAVA_HOME="${JAVA_HOME:-/home/box/tools/jdk17}"
  export ANDROID_HOME="${ANDROID_HOME:-/home/box/tools/android-sdk}"
fi
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
export PATH="${JAVA_HOME:+$JAVA_HOME/bin:}$SRC/node_modules/.bin:$PATH"

python3 - << PY
from pathlib import Path
p = Path("$GRADLE")
t = p.read_text()
t = __import__("re").sub(r"versionCode \d+", "versionCode $CODE", t, count=1)
t = __import__("re").sub(r'versionName "[^"]+"', 'versionName "$NAME"', t, count=1)
p.write_text(t)
print("version ->", "$CODE", "$NAME")
PY

cd "$SRC"
# Never bake XAI_API_KEY, a Worker URL, or an app token into the APK.
if [ -n "${XAI_API_KEY:-}" ]; then
  unset XAI_API_KEY
fi
unset VITE_SONARA_API_URL
unset VITE_SONARA_API_TOKEN
export VITE_SONARA_PRESET=0
export SONARA_APK=1
echo "build: no baked-in connection (configure in Settings)"
export PATH="$SRC/node_modules/.bin:$PATH"
node scripts/with-app-env.mjs vite build

WWW="$ROOT/www"
rm -rf "$WWW"
mkdir -p "$WWW"
cp -a "$SRC/dist/client/." "$WWW/"
rm -f "$WWW/sw.js"
python3 - << PY
from pathlib import Path
import re
www = Path(r'''$WWW''')
shell = www / "_shell.html"
html_src = shell.read_text() if shell.exists() else (www / "index.html").read_text()
css = next((www / "assets").glob("styles-*.css")).name
html = re.sub(r"/assets/styles-[^\"']+\.css", f"/assets/{css}", html_src)
(www / "index.html").write_text(html)
if shell.exists():
    shell.unlink()
print("index.html css ->", css)
PY

cd "$ROOT"
npx cap sync android

cd "$ANDROID_DIR"
chmod +x gradlew
./gradlew assembleRelease --no-daemon

cp -f "$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk" "$OUT"
echo "APK -> $OUT"
ls -lh "$OUT"

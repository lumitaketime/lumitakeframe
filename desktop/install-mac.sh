#!/bin/bash
# Builds Lumitake Album on this Mac and installs it in Applications. Paste into Terminal:
#
#   curl -fsSL https://raw.githubusercontent.com/lumitaketime/lumitakeframe/ccr-fdaf7a33-ic5olg/desktop/install-mac.sh | bash
#
# It downloads the source and a private copy of Node.js into a temporary folder, builds the app
# for this Mac (Apple silicon or Intel), copies it to Applications, puts the .dmg in Downloads and
# removes the temporary folder. Nothing else is installed. An app built on this Mac opens without
# the "Open Anyway" step a downloaded app needs.
#
# Everything runs inside main, so bash has read the whole script before a command can read the pipe.
# Variables are always written as ${NAME}: macOS bash 3.2 would read a following Chinese character
# into a bare $NAME.
set -euo pipefail

main() {
 local REPO=lumitaketime/lumitakeframe
 local REF=${LUMITAKE_REF:-ccr-fdaf7a33-ic5olg}
 local APP="Lumitake Album"
 local WORK="${TMPDIR:-/tmp}/lumitake-album-build"

 step() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
 fail() { printf '\n\033[31m✕ %s\033[0m\n' "$*" >&2; exit 1; }

 [ "$(uname -s)" = Darwin ] || fail "這個安裝程式只能在 Mac 上執行。This installer is for macOS."
 local ARCH=x64
 [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] && ARCH=arm64
 local DEST=/Applications
 [ -w "${DEST}" ] || { DEST="${HOME}/Applications"; mkdir -p "${DEST}"; }

 step "準備建置 Lumitake Album（${ARCH}）· Preparing the build"
 rm -rf "${WORK}"
 mkdir -p "${WORK}"
 cd "${WORK}"

 # Node.js 22.12 or newer is needed; otherwise use a private copy of the current Node 24 LTS.
 if ! command -v node >/dev/null 2>&1 || ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)' 2>/dev/null; then
  step "下載 Node.js（只用在這次建置）· Downloading Node.js for this build"
  local BASE=https://nodejs.org/dist/latest-v24.x FILE
  curl -fsSL "${BASE}/SHASUMS256.txt" -o SHASUMS256.txt
  FILE=$(grep -o "node-v[0-9.]*-darwin-${ARCH}\.tar\.gz" SHASUMS256.txt | head -1)
  [ -n "${FILE}" ] || fail "找不到 Node.js 下載檔。Could not find Node.js."
  curl -fL --progress-bar "${BASE}/${FILE}" -o "${FILE}"
  grep " ${FILE}\$" SHASUMS256.txt > node.sha256
  shasum -a 256 -c node.sha256 >/dev/null || fail "Node.js 下載檔驗證失敗。Node.js download did not verify."
  tar -xzf "${FILE}"
  export PATH="${WORK}/${FILE%.tar.gz}/bin:${PATH}"
 fi
 echo "Node.js $(node --version)"

 step "下載程式原始碼 · Downloading the source"
 mkdir src
 # The exact commit is fetched (and shown in the app's Help) when GitHub says which one is current.
 # LUMITAKE_REF may also be an exact commit (CI installs the one it tests).
 local SHA
 if [[ "${REF}" =~ ^[0-9a-f]{40}$ ]]; then SHA=${REF}
 else SHA=$(curl -fsSL -H "Accept: application/vnd.github.sha" "https://api.github.com/repos/${REPO}/commits/${REF}" 2>/dev/null | head -c 40 || true)
 fi
 if [[ "${SHA}" =~ ^[0-9a-f]{40}$ ]]; then
  curl -fL --progress-bar "https://github.com/${REPO}/archive/${SHA}.tar.gz" | tar -xz -C src --strip-components 1
  export LUMITAKE_COMMIT="${SHA:0:7}"
 else
  curl -fL --progress-bar "https://github.com/${REPO}/archive/refs/heads/${REF}.tar.gz" | tar -xz -C src --strip-components 1
 fi
 cd src

 step "安裝建置工具（約 1–3 分鐘）· Installing build tools"
 export npm_config_update_notifier=false ELECTRON_SKIP_BINARY_DOWNLOAD=1
 npx -y pnpm@11.19.0 install --frozen-lockfile --reporter=silent
 (cd desktop && npx -y pnpm@10.28.0 install --frozen-lockfile --reporter=silent)

 step "建置 App 與 .dmg（約 1–3 分鐘）· Building the app and the .dmg"
 (cd desktop && ARCH=${ARCH} node build/build-mac.mjs)
 local DMG
 DMG=$(ls desktop/out/Lumitake-Album-*-"${ARCH}".dmg | head -1)

 step "安裝到 ${DEST} · Installing"
 osascript -e "quit app \"${APP}\"" >/dev/null 2>&1 || true
 local MNT
 MNT=$(mktemp -d)
 hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "${MNT}" "${DMG}" >/dev/null
 rm -rf "${DEST}/${APP}.app"
 ditto "${MNT}/${APP}.app" "${DEST}/${APP}.app"
 hdiutil detach "${MNT}" -quiet || hdiutil detach "${MNT}" -force -quiet || true
 rmdir "${MNT}" 2>/dev/null || true
 cp "${DMG}" "${HOME}/Downloads/" 2>/dev/null || true

 cd /
 rm -rf "${WORK}"
 step "完成！已安裝到 ${DEST}/${APP}.app · Done"
 echo "安裝檔也複製了一份到「下載項目」：$(basename "${DMG}")"
 open "${DEST}/${APP}.app"
}

main

#!/bin/bash
# Builds Lumitake Album on this Mac and installs it in Applications.
#
# The repository is private, so downloads use a GitHub token kept in the Mac's Keychain. Once,
# store a read-only token (see README, "Mac App"):
#
#   security add-generic-password -U -a "$USER" -s lumitake-github -w
#
# then paste into Terminal (the same line updates the app later):
#
#   curl -fsSL -H "Authorization: Bearer $(security find-generic-password -s lumitake-github -w)" -H "Accept: application/vnd.github.raw" "https://api.github.com/repos/lumitaketime/lumitakeframe/contents/desktop/install-mac.sh?ref=ccr-fdaf7a33-ic5olg" | bash
#
# It downloads the source and a private copy of Node.js into a temporary folder, builds the app
# for this Mac (Apple silicon or Intel), copies it to Applications, puts the .dmg in Downloads and
# removes the temporary folder. Nothing else is installed. An app built on this Mac opens without
# the "Open Anyway" step a downloaded app needs. LUMITAKE_TOKEN, when set, is used instead of the
# Keychain (CI passes its own token that way).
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
 fail() { rm -f "${WORK}/.auth"; printf '\n\033[31m✕ %s\033[0m\n' "$*" >&2; exit 1; }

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
 # The token goes to curl in a file only this user can read, not on its command line.
 local TOKEN=${LUMITAKE_TOKEN:-}
 [ -n "${TOKEN}" ] || TOKEN=$(security find-generic-password -s lumitake-github -w 2>/dev/null || true)
 local AUTH="${WORK}/.auth"
 (umask 077; : > "${AUTH}")
 [ -z "${TOKEN}" ] || printf 'Authorization: Bearer %s\n' "${TOKEN}" > "${AUTH}"
 api() { curl -fsSL -H @"${AUTH}" -H "X-GitHub-Api-Version: 2022-11-28" "$@"; }
 local HELP="請確認鑰匙圈裡的 GitHub 權杖（lumitake-github）有效、未過期，且可讀取 ${REPO}（Contents: Read-only）。設定方式見 README「Mac App」。
Check the GitHub token in the Keychain (lumitake-github): valid, not expired, and allowed to read ${REPO} (Contents: Read-only). See README, \"Mac App\"."
 [ -n "${TOKEN}" ] || printf '\033[33m! 找不到 GitHub 權杖，以公開方式下載。No GitHub token found; trying without one.\033[0m\n'
 # LUMITAKE_REF may be an exact commit (CI installs the one it tests); a branch is resolved to its
 # current commit, which the app shows in Help.
 local SHA
 if [[ "${REF}" =~ ^[0-9a-f]{40}$ ]]; then SHA=${REF}
 else SHA=$(api -H "Accept: application/vnd.github.sha" "https://api.github.com/repos/${REPO}/commits/${REF}" 2>/dev/null | head -c 40 || true)
 fi
 [[ "${SHA}" =~ ^[0-9a-f]{40}$ ]] || fail "無法取得最新版本。Could not look up the latest version.
${HELP}"
 mkdir src
 api -H "Accept: application/vnd.github+json" "https://api.github.com/repos/${REPO}/tarball/${SHA}" -o source.tar.gz || fail "原始碼下載失敗。The source did not download.
${HELP}"
 rm -f "${AUTH}"
 tar -xzf source.tar.gz -C src --strip-components 1
 rm -f source.tar.gz
 export LUMITAKE_COMMIT="${SHA:0:7}"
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

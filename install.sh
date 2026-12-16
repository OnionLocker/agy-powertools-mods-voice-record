#!/usr/bin/env bash
set -euo pipefail

PLUGIN_ID="agy-powertools-mods-voice-record"
REPO_URL="https://github.com/OnionLocker/${PLUGIN_ID}"
BRANCH="${1:-main}"
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_ID}"

SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

TEMP_DIR=""
cleanup() {
  if [ -n "$TEMP_DIR" ] && [ -d "$TEMP_DIR" ]; then
    rm -rf "$TEMP_DIR"
  fi
}
trap cleanup EXIT

if [ -n "$SCRIPT_DIR" ] && [ -f "${SCRIPT_DIR}/plugin.json" ]; then
  SOURCE_DIR="$SCRIPT_DIR"
else
  TEMP_DIR="$(mktemp -d)"
  ARCHIVE_URL="${REPO_URL}/archive/refs/heads/${BRANCH}.tar.gz"
  echo "Downloading ${PLUGIN_ID} from ${ARCHIVE_URL} ..."
  curl -fsSL "$ARCHIVE_URL" | tar -xz -C "$TEMP_DIR"
  SOURCE_DIR="$(find "$TEMP_DIR" -maxdepth 2 -name plugin.json -exec dirname {} \; | head -n 1)"
  if [ -z "$SOURCE_DIR" ]; then
    echo "Error: failed to locate plugin.json in downloaded archive." >&2
    exit 1
  fi
fi

echo "Installing ${PLUGIN_ID} to ${TARGET_DIR} ..."
mkdir -p "$TARGET_DIR"
for item in plugin.json hooks.json README.md README_EN.md LICENSE assets rules scripts sidecars; do
  if [ -e "${SOURCE_DIR}/${item}" ]; then
    cp -R "${SOURCE_DIR}/${item}" "${TARGET_DIR}/"
  fi
done

echo ""
echo "Installed ${PLUGIN_ID} successfully!"
echo "Make sure Antigravity is launched with --remote-debugging-port=0 (or via agy-powertools),"
echo "then restart Antigravity for the Voice Recorder button to appear."

#!/usr/bin/env bash
set -euo pipefail

PLUGIN_ID="agy-powertools-mods-voice-record"
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_ID}"

if [ -d "$TARGET_DIR" ]; then
  rm -rf "$TARGET_DIR"
  echo "Removed ${TARGET_DIR}"
else
  echo "${PLUGIN_ID} is not installed at ${TARGET_DIR}"
fi

echo "Restart Antigravity to complete uninstallation."

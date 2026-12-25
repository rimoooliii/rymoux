#!/bin/bash
# After an installation: keeps the application it replaced, to go back to, and deletes what earlier installations left.
# Usage: prune-installs.sh <this installation's temporary folder>
set -euo pipefail
work=$1
[[ "$(basename "$work")" == rymoux-install.* && -d "$work/previous.app" ]] || exit 0
# The build itself is installed by now.
rm -rf "$work/rymoux.app"
find "$(dirname "$work")" -maxdepth 1 -type d -name 'rymoux-install.??????' ! -name "$(basename "$work")" -exec rm -rf {} +

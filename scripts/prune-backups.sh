#!/bin/bash
# Keeps the newest 3 backups that install-macos.sh made of the data folder; older ones go to the Trash, never deleted.
# Usage: prune-backups.sh <data folder> <Rymoux program>
set -euo pipefail
data=$1 program=$2
# Only the script's own backups: <data>.backup-<date>-<time>, a real folder that holds conversations. Newest first.
find "$(dirname "$data")" -maxdepth 1 -type d -name "$(basename "$data").backup-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]" | sort -r | tail -n +4 |
while IFS= read -r old; do
    [[ -d "$old/sessions" ]] || continue
    "$program" --trash-project-folder "$old" && printf '旧备份已移到废纸篓：%s\n' "$old"
done

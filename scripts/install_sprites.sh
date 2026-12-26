#!/usr/bin/env bash
# One-time, opt-in installation of user-authorized artwork; no runtime downloads.
set -euo pipefail
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
dest="$repo_root/.local/smogon-sprites"
source_url="https://github.com/smogon/sprites.git"

if [[ -L "$repo_root/.local" ]]; then
  printf '%s\n' "Refusing to install through a symbolic link. Leaving it untouched." >&2
  exit 1
fi
mkdir -p "$repo_root/.local"
if [[ -e "$dest" || -L "$dest" ]]; then
  if [[ -L "$dest" || ! -d "$dest/.git" ]]; then
    printf '%s\n' "Existing sprite path is not a normal Git checkout. Leaving it untouched." >&2
    exit 1
  fi
  remote="$(git -C "$dest" remote get-url origin)"
  if [[ "$remote" != "$source_url" && "$remote" != "https://github.com/smogon/sprites" ]]; then
    printf '%s\n' "Existing sprite checkout has a different origin. Leaving it untouched." >&2
    exit 1
  fi
else
  git clone --depth 1 --filter=blob:none --sparse "$source_url" "$dest"
fi
# Limit the checkout to the selected pixel-art battle sprites and roster icons.
git -C "$dest" sparse-checkout set src/sprites/gen5 src/minisprites/pokemon/gen6 src/minisprites/pokemon/gen8
if [[ ! -d "$dest/src/sprites/gen5" ]]; then
  printf '%s\n' "The expected battle sprite directory is missing. Check the repository layout." >&2
  exit 1
fi
printf '\n%s\n' "Sprite pack ready. Restart the replay server; no per-Pokémon import is needed."
printf 'Sprite source revision: '
git -C "$dest" rev-parse HEAD

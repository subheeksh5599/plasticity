#!/usr/bin/env bash
# Build the release artifacts locally, the same way .github/workflows/release.yml builds them,
# and print each one's size and sha256.
#
#   scripts/build-release.sh               writes target/release-wasm/*.wasm and SHA256SUMS
#   OUT=dir scripts/build-release.sh       somewhere else
#
# The release workflow builds with stellar-cli 30.1.0 and the latest stable Rust on GitHub's
# runner. The same source built with another rustc or CLI version can give different bytes, so
# a local hash is a check that the builds work, not the hash of the release: deploy the
# downloaded release artifact (docs/VERIFIED-BUILD.md), not a local build, to get "source
# verified" on stellar.expert.
set -euo pipefail
cd "$(dirname "$0")/.."

REPO=${REPO:-subheeksh5599/plasticity}   # stored in each wasm as source_repo (SEP-55)
OUT=${OUT:-target/release-wasm}
mkdir -p "$OUT"
rm -f "$OUT"/*.wasm "$OUT/SHA256SUMS"

# artifact, cargo package, cargo features ("-" for none). Keep in step with release.yml.
ARTIFACTS=(
  "plasticity-pool8 plasticity-pool -"
  "plasticity-pool9-surcharge plasticity-pool surcharge"
  "plasticity-pool10-side plasticity-pool side"
  "plasticity-guard plasticity-guard -"
  "plasticity-router plasticity-router -"
  "plasticity-chat plasticity-chat -"
)

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
for row in "${ARTIFACTS[@]}"; do
  read -r name pkg features <<<"$row"
  [ "$features" = "-" ] && features=""
  stellar contract build --package "$pkg" ${features:+--features "$features"} --optimize \
    --meta "source_repo=github:$REPO" --out-dir "$TMP/$name" >/dev/null 2>&1 \
    || { echo "build failed: $name ($pkg${features:+ --features $features})" >&2; exit 1; }
  cp "$TMP/$name/${pkg//-/_}.wasm" "$OUT/$name.wasm"
done

(cd "$OUT" && sha256sum ./*.wasm | sed 's| \./| |' >SHA256SUMS)
echo "stellar $(stellar --version 2>/dev/null | head -1 | cut -d" " -f2), $(rustc --version)"
printf '%-34s %8s  %s\n' artifact bytes sha256
while read -r hash file; do
  printf '%-34s %8s  %s\n' "$file" "$(stat -c %s "$OUT/$file")" "$hash"
done <"$OUT/SHA256SUMS"

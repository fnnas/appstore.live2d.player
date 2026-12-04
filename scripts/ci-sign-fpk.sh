#!/usr/bin/env bash
set -euo pipefail
set +x

platform=$1
filename=$2
if [[ -z "${LIVE2D_SIGNING_KEY_PEM:-}" || -z "${LIVE2D_SIGNING_CERT_PEM:-}" ]]; then
    echo "::error::Configure the separate $platform signing key and certificate secrets."
    exit 1
fi

(
    umask 077
    signing_dir=$(mktemp -d "$RUNNER_TEMP/fpk-signing.XXXXXX")
    trap 'rm -f -- "$signing_dir/developer.key" "$signing_dir/developer.crt"; rmdir -- "$signing_dir"' EXIT
    printf '%s\n' "$LIVE2D_SIGNING_KEY_PEM" > "$signing_dir/developer.key"
    printf '%s\n' "$LIVE2D_SIGNING_CERT_PEM" > "$signing_dir/developer.crt"
    unset LIVE2D_SIGNING_KEY_PEM LIVE2D_SIGNING_CERT_PEM
    LIVE2D_SIGNING_KEY="$signing_dir/developer.key" \
        LIVE2D_SIGNING_CERT="$signing_dir/developer.crt" \
        LIVE2D_SIGNING_PLATFORM="$platform" \
        python -B scripts/pack.py .cache/stage --sign --output "dist/$filename"
)

cd dist
sha256sum --check --strict "$filename.sha256"

#!/usr/bin/env bash
set -Eeuo pipefail

[[ ${1-} =~ ^main-[0-9a-f]{12}$ ]] || { echo 'Se requiere main-<sha de 12 caracteres>.' >&2; exit 1; }
[[ $EUID -ne 0 ]] || { echo 'Compila sin privilegios de root.' >&2; exit 1; }
export APP_VERSION=$1
export CI=true
corepack pnpm install --frozen-lockfile
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
corepack pnpm test:production

mkdir -p artifacts
stage=$(mktemp -d artifacts/package.XXXXXXXX)
trap 'rm -rf --one-file-system -- "$stage"' EXIT
cp -a .output/. "$stage/"
install -D -m 0644 deploy/homelab.env.example "$stage/deploy/homelab.env.example"
install -m 0644 deploy/jona-homelab.service "$stage/deploy/"
install -m 0644 README.md "$stage/"
printf '%s\n' "$APP_VERSION" > "$stage/RELEASE_VERSION"
tar -czf artifacts/jona-homelab.tar.gz -C "$stage" .
(cd artifacts && sha256sum jona-homelab.tar.gz > jona-homelab.tar.gz.sha256)

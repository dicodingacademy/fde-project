#!/usr/bin/env bash
# Build image produksi lalu kirim ke Docker Hub.
#
#   DOCKER_IMAGE=akun/fde-umkm ./scripts/docker-publish.sh           # versi dari package.json
#   DOCKER_IMAGE=akun/fde-umkm ./scripts/docker-publish.sh 1.2.0     # versi tertentu
#   DRY_RUN=1 DOCKER_IMAGE=akun/fde-umkm ./scripts/docker-publish.sh # build lokal saja, tanpa push
#
# Tag yang dikirim: <versi>, sha-<commit>, dan latest (matikan dengan NO_LATEST=1).
# Opsi lain:
#   PLATFORMS=linux/amd64,linux/arm64   build multi-arsitektur (default linux/amd64)
#   ALLOW_DIRTY=1                       izinkan build dengan perubahan yang belum di-commit
# Sebelumnya login sekali: docker login
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "✘ $*" >&2; exit 1; }

IMAGE="${DOCKER_IMAGE:-}"
[[ -n "$IMAGE" ]] || die "Isi DOCKER_IMAGE, misalnya: DOCKER_IMAGE=akun-dockerhub/fde-umkm $0"
[[ "$IMAGE" == */* ]] || die "DOCKER_IMAGE harus berformat <akun>/<nama>, misalnya akun-dockerhub/fde-umkm"

VERSION="${1:-$(node -p "require('./package.json').version")}"
[[ "$VERSION" =~ ^[0-9A-Za-z][0-9A-Za-z._-]*$ ]] || die "Versi \"$VERSION\" bukan tag Docker yang valid."
PLATFORMS="${PLATFORMS:-linux/amd64}"

docker info >/dev/null 2>&1 || die "Docker tidak berjalan."

# Image harus bisa dilacak ke satu commit: tolak build dari working tree yang kotor.
SHA="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
if [[ -n "$(git status --porcelain 2>/dev/null)" && "${ALLOW_DIRTY:-}" != "1" ]]; then
  git status --short | head -10
  die "Ada perubahan yang belum di-commit. Commit dulu, atau jalankan dengan ALLOW_DIRTY=1."
fi
[[ -n "$(git status --porcelain 2>/dev/null)" ]] && SHA="${SHA}-dirty"

TAGS=(-t "$IMAGE:$VERSION" -t "$IMAGE:sha-$SHA")
[[ "${NO_LATEST:-}" == "1" ]] || TAGS+=(-t "$IMAGE:latest")

if [[ "${DRY_RUN:-}" == "1" ]]; then
  [[ "$PLATFORMS" == *,* ]] && die "DRY_RUN hanya bisa satu platform (image dimuat ke Docker lokal)."
  OUTPUT=(--load)
  echo "▸ Build lokal (tanpa push): $IMAGE:$VERSION ($PLATFORMS)"
else
  OUTPUT=(--push)
  echo "▸ Build & push: $IMAGE:$VERSION, sha-$SHA$([[ "${NO_LATEST:-}" == "1" ]] || echo ', latest') ($PLATFORMS)"
fi

docker buildx build \
  --platform "$PLATFORMS" \
  "${TAGS[@]}" \
  --label "org.opencontainers.image.title=fde-umkm" \
  --label "org.opencontainers.image.version=$VERSION" \
  --label "org.opencontainers.image.revision=$SHA" \
  --label "org.opencontainers.image.created=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  "${OUTPUT[@]}" \
  .

echo "✔ Selesai: $IMAGE:$VERSION"
if [[ "${DRY_RUN:-}" != "1" ]]; then
  echo "  Di server: APP_VERSION=$VERSION docker compose -f docker-compose.prod.yml --env-file .env.prod up -d"
fi

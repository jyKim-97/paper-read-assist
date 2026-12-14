#!/usr/bin/env bash
# Publish a new plugin version that Zotero picks up through "Check for Updates".
# Usage: make release VERSION=0.6.1
set -euo pipefail

VERSION="${1:?usage: make release VERSION=x.y.z}"
REPO="jyKim-97/paper-read-assist"
PLUGIN_ID="ask-gpt@paper-read-assist"
TAG="v${VERSION}"
XPI="dist/ask-gpt.xpi"

cd "$(dirname "$0")/.."
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "VERSION must be x.y.z" >&2; exit 1; }
[[ -z "$(git status --porcelain)" ]] || { echo "Commit or stash changes first." >&2; exit 1; }
git rev-parse "$TAG" >/dev/null 2>&1 && { echo "Tag $TAG already exists." >&2; exit 1; }

# 1. Bump both manifests, build, and publish the xpi as a GitHub release.
for m in zotero-plugin/manifest.json chrome-extension/manifest.json; do
  sed -i '' -E "s/\"version\": \"[^\"]+\"/\"version\": \"${VERSION}\"/" "$m"
done
make xpi
git commit -qam "Release ${TAG}"
git tag "$TAG"
git push -q origin HEAD "$TAG"
gh release create "$TAG" "$XPI" --repo "$REPO" --title "$TAG" --notes "Zotero: 도구 → 플러그인 → 업데이트 확인. Chrome 확장: chrome://extensions에서 새로고침."

# 2. Only now point the update manifest at it, so Zotero never sees a link that is not there yet.
HASH="sha256:$(shasum -a 256 "$XPI" | cut -d' ' -f1)"
cat > updates.json <<JSON
{
  "addons": {
    "${PLUGIN_ID}": {
      "updates": [
        {
          "version": "${VERSION}",
          "update_link": "https://github.com/${REPO}/releases/download/${TAG}/ask-gpt.xpi",
          "update_hash": "${HASH}",
          "applications": { "zotero": { "strict_min_version": "6.999" } }
        }
      ]
    }
  }
}
JSON
git commit -qam "updates.json → ${TAG}" 2>/dev/null || { git add updates.json && git commit -qm "updates.json → ${TAG}"; }
git push -q origin HEAD
echo "Released ${TAG}"

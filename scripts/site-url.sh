#!/usr/bin/env bash
# Prints the public site address for this repository on GitHub Pages.
OWNER="${GITHUB_REPOSITORY_OWNER,,}"
REPO="${GITHUB_REPOSITORY#*/}"
if [ "${REPO,,}" = "$OWNER.github.io" ]; then
  echo "https://$OWNER.github.io/"
else
  echo "https://$OWNER.github.io/$REPO/"
fi

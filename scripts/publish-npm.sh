#!/usr/bin/env bash
# Publishes the npm package in the current folder (release.yml), unless this version is already on npm: the first
# release goes by hand (RELEASING.md), and a workflow run that's started again shouldn't fail on what went out.
set -euo pipefail
name=$(node -p "require('./package.json').name")
version=$(node -p "require('./package.json').version")
if npm view "$name@$version" version > /dev/null 2>&1; then
  echo "$name $version is already on npm."
  exit 0
fi
npm ci
npm test
# Verbose: when trusted publishing's token exchange fails, npm says why only at this level (the "oidc" lines), then
# publishes without a token and fails with a bare E404. npm hides tokens in its logs.
npm --version
npm publish --access public --loglevel verbose

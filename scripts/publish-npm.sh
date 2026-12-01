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
npm publish --access public

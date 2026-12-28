#!/bin/sh
# Package addon/ as build/zotsort-<version>.xpi
set -e
cd "$(dirname "$0")/.."
version=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' addon/manifest.json)
mkdir -p build
rm -f "build/zotsort-$version.xpi"
(cd addon && zip -qrX "../build/zotsort-$version.xpi" . -x '.*' '*/.*')
echo "build/zotsort-$version.xpi"

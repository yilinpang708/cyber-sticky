#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
APP="$PWD/build/Cyber Sticky.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
node prepare.mjs
swiftc -swift-version 5 -O Sources/main.swift -o "$APP/Contents/MacOS/CyberSticky" -framework Cocoa -framework WebKit -framework Speech -framework AVFoundation -framework ApplicationServices -lsqlite3
cp Info.plist "$APP/Contents/Info.plist"
cp -R Resources/. "$APP/Contents/Resources/"
EXT="$APP/Contents/PlugIns/CyberStickyFinder.appex"
mkdir -p "$EXT/Contents/MacOS"
clang -fobjc-arc -O2 -fapplication-extension FinderExtension/FinderExtension.m -o "$EXT/Contents/MacOS/CyberStickyFinder" -framework Cocoa -framework FinderSync -Wl,-e,_NSExtensionMain
cp FinderExtension/Info.plist "$EXT/Contents/Info.plist"
codesign --force --sign - --entitlements FinderExtension/Entitlements.plist "$EXT"
codesign --force --sign - "$APP"
echo "Built $APP"

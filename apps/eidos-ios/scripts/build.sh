#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
platform="${1:-iphonesimulator}"
case "$platform" in
  iphonesimulator) target=aarch64-apple-ios-sim ;;
  iphoneos) target=aarch64-apple-ios ;;
  *) echo 'Usage: bash scripts/build.sh [iphonesimulator|iphoneos]' >&2; exit 1 ;;
esac
mobile_rust_toolchain=1.99.0
if ! rustup target list --toolchain "$mobile_rust_toolchain" --installed | grep -qx "$target"; then
  echo "Missing Rust target. Install explicitly: rustup target add --toolchain $mobile_rust_toolchain $target" >&2
  exit 1
fi
pnpm build:web
export SDKROOT="$(xcrun --sdk "$platform" --show-sdk-path)"
export BINDGEN_EXTRA_CLANG_ARGS="-isysroot $SDKROOT -mios-version-min=17.0"
export IPHONEOS_DEPLOYMENT_TARGET=17.0
native_workspace="$(node ../../scripts/prepare-mobile-native.mjs ios)"
(
  cd "$native_workspace"
  cargo "+$mobile_rust_toolchain" build -p eidos-mobile-host --features ffi,planned-transfer-progress --target-dir "$native_workspace/target" --locked --target "$target" --release
)
mkdir -p "build/native/$platform"
cp "$native_workspace/target/$target/release/libeidos_mobile_host.a" "build/native/$platform/"
xcodegen generate
xcodebuild -project EidosIOS.xcodeproj -scheme EidosIOS -sdk "$platform" -configuration Debug -derivedDataPath build/DerivedData ARCHS=arm64 build

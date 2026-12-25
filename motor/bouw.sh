#!/usr/bin/env bash
# Bouwt de AI-motor (motor/llm.cpp op llama.cpp) als volledig statische programma's: arm64 (telefoons en arm-servers) en
# x86_64 (gewone servers), met zig (geen NDK). Overgenomen uit René Tools (tools/llm-build.sh).
# Gebruik: motor/bouw.sh        Vereist: pip install ziglang==0.17.1 ; cmake ; ninja ; git
# Zet de uitkomst in motor/jni/arm64-v8a/libllm.so en motor/linux-x64/llm en werkt motor/SHA256SUMS bij. De bron van
# llama.cpp en het tussenwerk staan in $MOTOR_WERK (standaard ~/.cache/eigen-motor), niet in de repository.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ZIG_VERSION="0.17.1"   # vaste zig-versie (pip install ziglang==ZIG_VERSION); een andere geeft een ander bestand
if [ "$(python3 -m ziglang version 2>/dev/null)" != "$ZIG_VERSION" ]; then
  echo "zig $ZIG_VERSION nodig: pip install --break-system-packages ziglang==$ZIG_VERSION" >&2; exit 1
fi
TAG="${LLAMA_TAG:-v1.2.0}"                       # vaste versie van llama.cpp
COMMIT="7b923e60af99239b876f33c192b736623ab573cf" # moet bij die versie horen (controle)
WERK="${MOTOR_WERK:-$HOME/.cache/eigen-motor}"; mkdir -p "$WERK"
SRC="$WERK/lcpp"
ARCH="${1:-generic+v8_2a+dotprod+fullfp16}"   # zig -mcpu-notatie, zoals whisper
WRAP="$WERK/zigwrap"
OUT="$HERE"
mkdir -p "$WRAP" "$OUT/jni/arm64-v8a" "$OUT/linux-x64"

if [ ! -d "$SRC/.git" ]; then git clone -q --depth 1 --branch "$TAG" https://github.com/ggml-org/llama.cpp "$SRC"; fi
got="$(git -C "$SRC" rev-parse HEAD)"
[ "$got" = "$COMMIT" ] || { echo "llama.cpp $TAG heeft commit $got, verwacht $COMMIT" >&2; exit 1; }

for t in aarch64-linux-musl x86_64-linux-musl; do
  printf '#!/bin/sh\nexec python3 -m ziglang cc  -target %s "$@"\n' "$t" > "$WRAP/$t-cc"
  printf '#!/bin/sh\nexec python3 -m ziglang c++ -target %s "$@"\n' "$t" > "$WRAP/$t-c++"
done
for t in ar ranlib; do printf '#!/bin/sh\nexec python3 -m ziglang %s "$@"\n' "$t" > "$WRAP/zig-$t"; done
chmod +x "$WRAP"/*

COMMON=(
  -G Ninja -DCMAKE_BUILD_TYPE=Release -DLLAMA_SRC="$SRC"
  -DBUILD_SHARED_LIBS=OFF -DGGML_STATIC=ON
  -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_METAL=OFF -DGGML_BLAS=OFF -DGGML_LLAMAFILE=ON
  -DGGML_VULKAN=OFF -DGGML_CUDA=OFF -DGGML_BACKEND_DL=OFF -DGGML_CCACHE=OFF
  -DCMAKE_AR="$WRAP/zig-ar" -DCMAKE_RANLIB="$WRAP/zig-ranlib"
  -DCMAKE_EXE_LINKER_FLAGS="-static -s"
)

# --- arm64 Android (statisch musl) ---
B="$WERK/build-llm-arm64"
cmake -S "$HERE" -B "$B" "${COMMON[@]}" \
  -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 \
  -DCMAKE_C_COMPILER="$WRAP/aarch64-linux-musl-cc" -DCMAKE_CXX_COMPILER="$WRAP/aarch64-linux-musl-c++" \
  -DCMAKE_C_FLAGS="-mcpu=$ARCH" -DCMAKE_CXX_FLAGS="-mcpu=$ARCH"
cmake --build "$B" --target llm -j"$(nproc)"
cp "$B/llm" "$OUT/jni/arm64-v8a/libllm.so"

# --- x86_64 (statisch musl): servers, en om hier te testen ---
BX="$WERK/build-llm-x86_64"
cmake -S "$HERE" -B "$BX" "${COMMON[@]}" \
  -DCMAKE_C_COMPILER="$WRAP/x86_64-linux-musl-cc" -DCMAKE_CXX_COMPILER="$WRAP/x86_64-linux-musl-c++" \
  -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON
cmake --build "$BX" --target llm -j"$(nproc)"
cp "$BX/llm" "$OUT/linux-x64/llm"
cd "$HERE" && chmod +x jni/arm64-v8a/libllm.so linux-x64/llm && sha256sum jni/arm64-v8a/libllm.so linux-x64/llm linux-*/whisper > SHA256SUMS && cat SHA256SUMS

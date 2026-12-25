#!/usr/bin/env bash
# Bouwt het spraakprogramma voor Gesprekken uitschrijven (src/persoonlijk/uitschrijven): whisper-cli van whisper.cpp, volledig
# statisch, voor gewone servers (x86_64) en arm-servers, met zig. Overgenomen uit René Tools (tools/whisper-build.sh).
# Gebruik: motor/bouw-whisper.sh        Vereist: pip install ziglang==0.17.1 ; cmake ; ninja ; git
# Zet de uitkomst in motor/linux-x64/whisper en motor/linux-arm64/whisper en werkt motor/SHA256SUMS bij.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ZIG_VERSION="0.17.1"   # dezelfde vaste versie als in bouw.sh
if [ "$(python3 -m ziglang version 2>/dev/null)" != "$ZIG_VERSION" ]; then
  echo "zig $ZIG_VERSION nodig: pip install --break-system-packages ziglang==$ZIG_VERSION" >&2; exit 1
fi
TAG="v1.9.6"                                      # vaste versie van whisper.cpp
COMMIT="96ec4d9823e9d0211944172da35f9f29134af990" # moet bij die versie horen (controle)
WERK="${MOTOR_WERK:-$HOME/.cache/eigen-motor}"; mkdir -p "$WERK"
SRC="$WERK/wcpp"; WRAP="$WERK/zigwrap"; mkdir -p "$WRAP" "$HERE/linux-x64" "$HERE/linux-arm64"

if [ ! -d "$SRC/.git" ]; then git clone -q --depth 1 --branch "$TAG" https://github.com/ggml-org/whisper.cpp "$SRC"; fi
got="$(git -C "$SRC" rev-parse HEAD)"
[ "$got" = "$COMMIT" ] || { echo "whisper.cpp $TAG heeft commit $got, verwacht $COMMIT" >&2; exit 1; }

for t in aarch64-linux-musl x86_64-linux-musl; do
  printf '#!/bin/sh\nexec python3 -m ziglang cc  -target %s "$@"\n' "$t" > "$WRAP/$t-cc"
  printf '#!/bin/sh\nexec python3 -m ziglang c++ -target %s "$@"\n' "$t" > "$WRAP/$t-c++"
done
for t in ar ranlib; do printf '#!/bin/sh\nexec python3 -m ziglang %s "$@"\n' "$t" > "$WRAP/zig-$t"; done
chmod +x "$WRAP"/*

COMMON=(
  -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_STATIC=ON
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DWHISPER_BUILD_EXAMPLES=ON
  -DWHISPER_CURL=OFF -DWHISPER_SDL2=OFF -DWHISPER_FFMPEG=OFF
  -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_METAL=OFF -DGGML_BLAS=OFF
  -DGGML_VULKAN=OFF -DGGML_CUDA=OFF -DGGML_BACKEND_DL=OFF -DGGML_CCACHE=OFF
  -DCMAKE_AR="$WRAP/zig-ar" -DCMAKE_RANLIB="$WRAP/zig-ranlib" -DCMAKE_EXE_LINKER_FLAGS="-static -s"
)
bouw() { # doel in motor/, zig-doel, vlaggen voor cmake
  local b="$WERK/build-whisper-$2"; local uit="$1" doel="$2"; shift 2
  cmake -S "$SRC" -B "$b" "${COMMON[@]}" -DCMAKE_C_COMPILER="$WRAP/$doel-cc" -DCMAKE_CXX_COMPILER="$WRAP/$doel-c++" "$@"
  cmake --build "$b" --target whisper-cli -j"$(nproc)"
  cp "$b/bin/whisper-cli" "$HERE/$uit/whisper"; chmod +x "$HERE/$uit/whisper"
}
ARCH="generic+v8_2a+dotprod+fullfp16"
bouw linux-arm64 aarch64-linux-musl -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 -DCMAKE_C_FLAGS="-mcpu=$ARCH" -DCMAKE_CXX_FLAGS="-mcpu=$ARCH"
bouw linux-x64 x86_64-linux-musl -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON
cd "$HERE" && sha256sum jni/arm64-v8a/libllm.so linux-x64/llm linux-x64/whisper linux-arm64/whisper > SHA256SUMS && cat SHA256SUMS

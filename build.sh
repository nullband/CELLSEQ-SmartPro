#!/bin/bash
# CELLSEQ for handhelds.  ./build.sh = try it on your computer    ./build.sh arm = TrimUI Smart Pro (Knulli, aarch64)
# Needs SDL2. The arm build also needs zig. ON AIR and MP3 need the LAME encoder (on arm: LAME_DIR=<static aarch64 build>).
set -e
cd "$(dirname "$0")"
SDLI="$(sdl2-config --prefix)/include/SDL2"; FLAGS=""; LIBS=""; QJS=vendor/quickjs; QF="quickjs dtoa libregexp libunicode cutils"
CF='-D_GNU_SOURCE -DCONFIG_VERSION="2026-06-04" -w'
assemble() {   # $1 = folder that gets the files the program reads
  mkdir -p "$1"/app/{web,fonts,vendor}
  cp -R app/src app/tools "$1"/app/; cp web/*.js "$1"/app/web/; cp vendor/fonts/* "$1"/app/fonts/; cp vendor/sheetjs/* "$1"/app/vendor/
}
if [ "$1" = "arm" ]; then
  g=build/arm; out=build/smartpro/cellseq; mkdir -p $g $out/data $out/Licenses
  for f in $QF; do zig cc -target aarch64-linux-gnu.2.28 -O3 -mcpu=cortex_a53 -D_GNU_SOURCE '-DCONFIG_VERSION="2026-06-04"' -w -c $QJS/$f.c -o $g/$f.o; done
  [ -n "$LAME_DIR" ] && { FLAGS="-DHAVE_LAME -I$LAME_DIR/include"; LIBS="$LAME_DIR/lib/libmp3lame.a"; }
  OBJ=$(for f in $QF; do echo $g/$f.o; done)
  # link against a stand-in SDL2 holding just the symbols used; the device supplies the real one
  c++ -std=c++17 -O1 -I. -iquote $QJS -I"$SDLI" -c src/main.cpp -o $g/probe.o
  nm -u $g/probe.o | grep -oE 'SDL_[A-Za-z0-9_]+' | sort -u | sed 's/.*/void *&(void){return 0;}/' > $g/sdlstub.c
  zig cc -target aarch64-linux-gnu.2.28 -shared -o $g/libSDL2-2.0.so.0 $g/sdlstub.c -Wl,-soname,libSDL2-2.0.so.0
  zig c++ -target aarch64-linux-gnu.2.28 -O3 -ffast-math -mcpu=cortex_a53 -std=c++17 -s -ffile-prefix-map="$HOME"=. $FLAGS -I. -iquote $QJS -I"$SDLI" src/main.cpp $OBJ $LIBS -L$g -l:libSDL2-2.0.so.0 -lm -lpthread -o $out/cellseq
  assemble $out; cp LICENSE README.md $out/; cp Licenses/* $out/Licenses/; cp port/CELLSEQ.sh build/smartpro/
  echo "built build/smartpro (copy CELLSEQ.sh and the cellseq folder into /userdata/roms/ports/)"
else
  g=build/host; mkdir -p $g
  for f in $QF; do cc -O2 -D_GNU_SOURCE '-DCONFIG_VERSION="2026-06-04"' -w -c $QJS/$f.c -o $g/$f.o; done
  if P=$(brew --prefix lame 2>/dev/null) && [ -f "$P/include/lame/lame.h" ]; then FLAGS="-DHAVE_LAME -I$P/include"; LIBS="-L$P/lib -lmp3lame"; fi
  OBJ=$(for f in $QF; do echo $g/$f.o; done)
  c++ -std=c++17 -O2 $FLAGS -I. -iquote $QJS $(sdl2-config --cflags) src/main.cpp $OBJ $(sdl2-config --libs) $LIBS -lm -lpthread -o build/cellseq
  assemble build; mkdir -p build/data; true
  echo "built. run:  cd build && ./cellseq"
fi

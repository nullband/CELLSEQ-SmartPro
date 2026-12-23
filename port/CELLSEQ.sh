#!/bin/sh
# CELLSEQ for Knulli handhelds. Put this file and the "cellseq" folder in /userdata/roms/ports/
APP=/userdata/roms/ports/cellseq
cd "$APP" || exit 1
LOG="$APP/cellseq.log"
( echo "=== $(date) ===" >> "$LOG" ) 2>/dev/null || LOG=/tmp/cellseq.log
mkdir -p "$APP/data" 2>> "$LOG"
# keep the CPU clock up while it runs, so a note arriving after an idle moment does not miss its audio deadline
GOV=/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor
OLDGOV=$(cat $GOV 2>/dev/null)
for g in /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor; do echo performance > "$g" 2>/dev/null; done
./cellseq >> "$LOG" 2>&1
rc=$?
for g in /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor; do echo "${OLDGOV:-schedutil}" > "$g" 2>/dev/null; done
if [ $rc -eq 126 ] || [ $rc -eq 127 ]; then
  echo "running from /tmp (exit $rc)" >> "$LOG"
  cp "$APP/cellseq" /tmp/cellseq_bin && chmod +x /tmp/cellseq_bin && /tmp/cellseq_bin >> "$LOG" 2>&1
fi

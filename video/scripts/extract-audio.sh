#!/usr/bin/env bash
# Extrai do vídeo original só o áudio dos trechos animados (pula o talking head)
# e junta tudo em public/audio.m4a, na mesma ordem e duração da composição Main.
# Uso: scripts/extract-audio.sh caminho/do/ParkerVideoLaunch.mp4
set -euo pipefail
SRC="${1:?informe o caminho do vídeo original}"
cd "$(dirname "$0")/.."
# Mesmos trechos de src/timeline.ts (KEEP_RANGES), em segundos.
RANGES=("2.0 3.5333" "7.9 15.8" "16.4 101.376")
FILTER=""; LABELS=""; i=0
for r in "${RANGES[@]}"; do
  set -- $r
  FILTER+="[0:a]atrim=start=$1:end=$2,asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=$(echo "$2 - $1 - 0.02" | bc):d=0.02[a$i];"
  LABELS+="[a$i]"; i=$((i+1))
done
FILTER+="${LABELS}concat=n=$i:v=0:a=1[out]"
ffmpeg -v error -y -i "$SRC" -filter_complex "$FILTER" -map "[out]" -c:a aac -b:a 192k public/audio.m4a
cp "$SRC" public/reference.mp4
echo "ok: public/audio.m4a e public/reference.mp4"

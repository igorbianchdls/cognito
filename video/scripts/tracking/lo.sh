#!/bin/bash
# Renderiza a composição Full em baixa resolução e mede a nota por cena contra o original.
# Requer orig.rgb no diretório atual: ffmpeg -i public/reference.mp4 -vf scale=480:270 -f rawvideo -pix_fmt rgb24 orig.rgb
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; VIDEO="$HERE/../.."
(cd "$VIDEO" && REMOTION_MB_SAMPLES=1 npx remotion render Full out/full-lo.mp4 --scale=0.25 --concurrency=4 --muted --log=error "$@" >/dev/null)
ffmpeg -v error -y -i "$VIDEO/out/full-lo.mp4" -f rawvideo -pix_fmt rgb24 rep.rgb
python3 -I "$HERE/score.py" orig.rgb rep.rgb

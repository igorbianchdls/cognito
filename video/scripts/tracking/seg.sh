#!/bin/bash
# seg.sh t0 t1 : renderiza o trecho em baixa e grava dentro de rep.rgb
PX=$PWD; cd VIDEO; a=$(python3 -c "print(round($1*30))"); b=$(python3 -c "print(round($2*30))"); o=$PX/seg_$a.mp4
REMOTION_MB_SAMPLES=${MB:-1} REMOTION_BROWSER=/opt/pw-browsers/chromium_headless_shell npx remotion render Full $o --frames=$a-$b --scale=0.25 --concurrency=4 --muted --log=error 2>&1 | grep -v "^\s*at " | head -8
cd $PX && ffmpeg -v error -y -i $o -f rawvideo -pix_fmt rgb24 seg_$a.rgb && python3 -I - $a <<'P'
import sys,numpy as np
a=int(sys.argv[1]); s=np.fromfile(f"seg_{a}.rgb",np.uint8).reshape(-1,270,480,3); r=np.memmap('rep.rgb',np.uint8,'r+').reshape(-1,270,480,3); n=min(len(s),len(r)-a); r[a:a+n]=s[:n]
P

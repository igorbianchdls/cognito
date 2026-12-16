# Réplica do vídeo de lançamento (Remotion)

Recria em código as partes animadas do vídeo de lançamento do Parker (sem o talking head), sincronizadas com o áudio original dos mesmos trechos. É um estudo interno de motion design: o nome, o mascote e os logos são da outra empresa, então não publique como peça própria. Para uma versão de vocês, troque marca e mídia.

## Stack

- Remotion 4 (React + TypeScript), 1920x1080 a 30 fps
- Animação com keyframes em spline contínua e molas (`kf` e `pop` em `src/util.ts`), CSS 3D e SVG
- Câmera sempre viva: cada cena tem um push-in de 2,5% (`Drift` em `src/Video.tsx`), como o original, que nunca fica parado
- Motion blur por sub-quadros (`src/components/MotionBlur.tsx`, 16 amostras, obturador de 180°). Para prévias rápidas: `REMOTION_MB_SAMPLES=1`
- Fontes locais em `public/fonts` (Inter, Caprasimo, Young Serif, Instrument Serif, todas OFL)

## Como usar

```bash
cd video
npm install
# Extrai o áudio dos trechos animados e copia o original para comparação
scripts/extract-audio.sh /caminho/ParkerVideoLaunch.mp4
# Recorta os cards UGC, rostos e imagem do tweet do original para public/media (fora do git)
python3 scripts/extract-media.py /caminho/ParkerVideoLaunch.mp4
npm run studio            # editor visual do Remotion
npm run render            # gera out/video.mp4
```

Se o Remotion não conseguir baixar o Chrome, aponte para um Chromium local:
`REMOTION_BROWSER=/caminho/do/chrome npx remotion render Main out/video.mp4`.

## Composições

- **Main**: vídeo final, só as animações (cerca de 94 s), com o áudio original.
- **Full**: linha do tempo inteira do original (1:41). Os trechos de talking head ficam pretos. Útil para acertar tempos.
- **Compare**: original em cima e réplica embaixo, quadro a quadro.

`node scripts/stills.mjs Compare out/stills 12.5 40 88` renderiza quadros soltos para conferência.

## Organização

- `src/timeline.ts`: trechos mantidos (`KEEP_RANGES`) e legendas, em segundos do vídeo original.
- `src/scenes/*`: uma cena por trecho. Cada uma exporta seu intervalo `[início, fim]` em segundos do original.
- `src/components/*`: mascote, letreiro, bolhas de vidro, cards de vídeo, ícones e telas de app.
- `src/components/DocContent.tsx`: texto real transcrito dos roteiros, notas de produção, shot list e briefs, usado nas telas de documento.
- `src/assets/traced.ts`: mascote, busto, letreiro e bigode vetorizados dos quadros do original (fontes SVG em `assets-src/`).

## Mídia

`public/media` (gerado por `scripts/extract-media.py`, fora do git) tem recortes tirados dos quadros do vídeo original: cards UGC (`ugc*.jpg`), rostos (`face*.jpg`) e a imagem do tweet, além de clipes curtos (`clips/grid0..grid5/NNN.jpg`, 33 quadros) dos cards da grade final, que tocam como vídeo. O componente `Media` (`src/components/Media.tsx`) escolhe um recorte pelo `seed` (`kind="ugc"` ou `"face"`). Com `kind="placeholder"` ele volta ao gradiente com silhueta. Para outra imagem, passe `src="media/arquivo.jpg"`; para um clipe, `clip="grid0"`. Esses recortes são do material original e servem só para o estudo interno.

## Rastreamento de câmera e plates

Para chegar mais perto do pixel perfect, as cenas com movimento de câmera livre seguem a câmera do original quadro a quadro:

- `scripts/tracking/track.py <nome> <t0> <t1> <tref> [margem]` calcula uma homografia por quadro (SIFT + RANSAC) entre `public/reference.mp4` e o quadro de referência `tref`. Grava `src/track/<nome>.json` (vai para o git) e um plate mediano da tela em `public/media/plates/<nome>.jpg` (fora do git, derivado do original). `FILL=1` preenche buracos e `PLATE_FROM`/`PLATE_TO`/`STEP` escolhem os quadros do plate. `comp.py` cola quadros nítidos sobre o plate.
- `src/components/Tracked.tsx` aplica a homografia como `matrix3d`. `Tracked` + `Plate` mostram o plate (a tela do original) com a câmera do original. `trackRelative(track, t, tref, base)` move o meu próprio layout com a mesma câmera, alinhado em `tref`.
- Comandos usados: `track.py ads 52.18 55.95 53.0 600` (Ads Manager, layout próprio), `track.py dash 26.7 29.0 28.3 1400` (Dashboard, layout próprio), `track.py insp 59.0 62.0 60.5 300` + `comp.py insp … 59.6 61.3` (Inspiration, plate) e `track.py sheet 93.3 96.45 96.3 250` (planilha final, plate). `plates/mascot_room.jpg` é o quarto de 16.9 com a cabeça do mascote removida por inpaint.
- `scripts/extract-media.py` também recorta os cards da grade final (`media/grid/pNN`, `bN`) e da prateleira (`media/shelf`).

### Medindo a semelhança

`scripts/tracking/lo.sh` renderiza a composição Full em 480x270 e roda `score.py`: SSIM em tons de cinza por cena (sem a faixa de legenda) e uma diferença de cor grosseira, contra `orig.rgb` (o original no mesmo tamanho; o comando está no cabeçalho do script). `view.py saida.jpg t1 t2 …` monta original | réplica nos tempos dados. A média ponderada passou de 0.686 para 0.713.

## Como os tempos foram medidos

Os keyframes de cada cena vêm de medições no original, não de estimativa: posições e escalas lidas quadro a quadro e uma curva de "energia de movimento" (diferença média entre quadros em 160x90) comparada entre original e réplica (composição Full). Os tempos estão em segundos do vídeo original.

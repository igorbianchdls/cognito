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

## Como os tempos foram medidos

Os keyframes de cada cena vêm de medições no original, não de estimativa: posições e escalas lidas quadro a quadro e uma curva de "energia de movimento" (diferença média entre quadros em 160x90) comparada entre original e réplica (composição Full). Os tempos estão em segundos do vídeo original.

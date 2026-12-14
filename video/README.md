# Réplica do vídeo de lançamento (Remotion)

Recria em código as partes animadas do vídeo de lançamento do Parker (sem o talking head), sincronizadas com o áudio original dos mesmos trechos. É um estudo interno de motion design: o nome, o mascote e os logos são da outra empresa, então não publique como peça própria. Para uma versão de vocês, troque marca e mídia.

## Stack

- Remotion 4 (React + TypeScript), 1920x1080 a 30 fps
- Animação com `interpolate`/keyframes (`src/util.ts`), CSS 3D e SVG
- Fontes locais em `public/fonts` (Inter, Caprasimo, Young Serif, Instrument Serif, todas OFL)

## Como usar

```bash
cd video
npm install
# Extrai o áudio dos trechos animados e copia o original para comparação
scripts/extract-audio.sh /caminho/ParkerVideoLaunch.mp4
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

## Mídia

Os vídeos UGC, rostos e logos do original não estão no projeto. No lugar deles há placeholders (gradiente com silhueta). Para usar mídia real, coloque os arquivos em `public/media` e passe `src="media/arquivo.jpg"` ao componente `Media` (`src/components/Media.tsx`).

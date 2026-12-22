# Réplica do vídeo de lançamento (Remotion)

Recria em código as partes animadas do vídeo de lançamento do Parker (sem o talking head), sincronizadas com o áudio original dos mesmos trechos. É um estudo interno de motion design: o nome, o mascote e os logos são da outra empresa, então não publique como peça própria. Para uma versão de vocês, troque marca e mídia.

## Stack

- Remotion 4 (React + TypeScript), 1920x1080 a 30 fps
- Animação com keyframes em spline contínua e molas (`kf` e `pop` em `src/util.ts`), CSS 3D e SVG
- Câmera medida no original, quadro a quadro, em todas as cenas (`src/track/*.json`; as cenas em `MEASURED`, em `src/Video.tsx`, não levam o push-in genérico `Drift`)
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
- `src/assets/traced.ts`: mascote, busto, letreiro e bigode vetorizados dos quadros do original (fontes SVG em `assets-src/`).

## Mídia: o que vem do original

`public/media` fica fora do git e é toda derivada do vídeo original. Serve só para este estudo interno.

- **Placas de tela** (`plates/`): telas limpas, montadas pela mediana de vários quadros, sem legenda, cursor nem mascote. São usadas em Ads Manager, Dashboard, Ideas, Scripts, Workflow, Inspiration, Briefs, roteiros (Docs), planilha e tweet. O movimento, as entradas, os cliques e a digitação são refeitos por cima.
- **Recortes**: fotos do anel, rostos, ícones de integração, textura do comprimido, bloco e bolhas dos logos, título do chat.
- **Clipes curtos**: cards de vídeo da grade, da prateleira e do leque, e o celular da cena dos roteiros.
- **Quadros do próprio original**: o plano do mascote no quarto (16,4–17,3 s) é o trecho original sem a legenda (`bust/`). É a única cena que não foi recriada.

## Rastreamento

`src/components/Tracked.tsx` aplica uma homografia por quadro como `matrix3d`. `Plate` mostra a placa inteira, `PlatePart` só um pedaço, para animar cada elemento separado.

Os scripts de medição estão em `scripts/tracking`. Eles rodam numa pasta de trabalho que tenha um atalho `VIDEO` para esta pasta, além de `orig.rgb` e `rep.rgb` (original e réplica em 480x270, veja `lo.sh`) e, para o anel, `ring_f.npy` (quadros 2716 em diante em resolução cheia). São o registro do método, com números de quadro fixos deste vídeo, e não uma ferramenta genérica.

- `pt.py`, `sf.py`: leitura de quadros, máscaras, composição de placas e rastreio por SIFT.
- `mres.py`, `tres.py`: medem o resíduo entre réplica e original (mascote e câmera) por ECC. Com `apply`, corrigem a trajetória.
- `rr/rrm/rs/rsm/rt/rx/rk.py`: anel de rostos: quadrilátero, identidade, brilho e textura de cada cartão.
- `ch1/ch2.py`: chat (altura da caixa, título, botão, letras digitadas por quadro). `tw*.py`: tweet. `pl*.py`: comprimido 3D. `dc*.py`: documentos. `wf*.py`, `id*.py`, `scr*.py`, `ig*.py`, `lg*.py`, `da3.py`: demais telas.
- `seg.sh t0 t1` rerrenderiza só um trecho e `score.py` dá a nota por cena.

`useT` arredonda o início da cena para o quadro em que ela entra. Sem isso, cenas que começam no meio de um quadro rodam até meio quadro fora de fase.

### Medindo a semelhança

`score.py` calcula o SSIM em tons de cinza por cena, em 480x270 e sem a faixa de legenda. A média ponderada foi de 0,686 (v3) para 0,713 (v4) e NOTA_V5 (v5). Telas quase brancas inflam essa nota, então confira também a olho nu.

## Como os tempos foram medidos

Os keyframes de cada cena vêm de medições no original, não de estimativa: posições e escalas lidas quadro a quadro e uma curva de "energia de movimento" (diferença média entre quadros em 160x90) comparada entre original e réplica (composição Full). Os tempos estão em segundos do vídeo original.

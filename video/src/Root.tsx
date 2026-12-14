import React from "react";
import { Composition } from "remotion";
import { Full, Main, Compare } from "./Video";
import { FPS, MAIN_DURATION_FRAMES, ORIGINAL_DURATION, f } from "./timeline";

export const RemotionRoot: React.FC = () => (
  <>
    {/* Vídeo final: só as animações, com o áudio original dos mesmos trechos. */}
    <Composition id="Main" component={Main} durationInFrames={MAIN_DURATION_FRAMES} fps={FPS} width={1920} height={1080} />
    {/* Linha do tempo inteira do original (talking head vira tela vazia). Útil para conferir tempos. */}
    <Composition id="Full" component={Full} durationInFrames={f(ORIGINAL_DURATION)} fps={FPS} width={1920} height={1080} />
    {/* Lado a lado com o original (precisa de public/reference.mp4). */}
    <Composition id="Compare" component={Compare} durationInFrames={f(ORIGINAL_DURATION)} fps={FPS} width={1920} height={1080} />
  </>
);

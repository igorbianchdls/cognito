import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { useT } from "./common";

export const MASCOT_IN: [number, number] = [16.4, 17.3];

/**
 * 0:16 — o mascote em busto. O rosto é animado quadro a quadro no original (piscada e boca),
 * então esta cena usa os próprios quadros extraídos dele, sem a legenda; os dois primeiros,
 * em que o apresentador ainda aparece atrás da cortina, repetem o primeiro quadro limpo.
 */
export const MascotIn: React.FC = () => {
  const k = Math.min(516, Math.max(494, Math.round(useT(MASCOT_IN[0]) * 30)));
  return (
    <AbsoluteFill>
      <Img src={staticFile(`media/bust/${k}.jpg`)} style={{ width: 1920, height: 1080 }} />
    </AbsoluteFill>
  );
};

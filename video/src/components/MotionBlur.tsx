import React from "react";
import { AbsoluteFill, Freeze, useCurrentFrame } from "remotion";

/**
 * Motion blur por sub-quadros (equivalente ao motion blur do After Effects, obturador
 * centrado no quadro). Cada amostra é a cena num instante fracionário; a camada i
 * entra com opacidade 1/(i+1) em blend normal, o que dá a média exata de todas as
 * amostras sem escurecer brancos (o `plus-lighter` em 8 bits perde ~3 níveis).
 */
export const MotionBlur: React.FC<{ samples: number; shutterAngle?: number; children: React.ReactNode }> = ({
  samples,
  shutterAngle = 180,
  children,
}) => {
  const frame = useCurrentFrame();
  if (samples <= 1) return <>{children}</>;
  const shutter = shutterAngle / 360;
  return (
    <AbsoluteFill style={{ isolation: "isolate" }}>
      {Array.from({ length: samples }, (_, i) => {
        const offset = shutter * (i / (samples - 1) - 0.5);
        return (
          <AbsoluteFill key={i} style={{ opacity: 1 / (i + 1) }}>
            <Freeze frame={frame + offset}>{children}</Freeze>
          </AbsoluteFill>
        );
      })}
    </AbsoluteFill>
  );
};

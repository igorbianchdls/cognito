import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { CAPTIONS, FPS } from "../timeline";
import { INTER } from "../theme";

/** Legenda queimada no estilo do original: caixa escura translúcida, Inter. */
export const Captions: React.FC = () => {
  const t = useCurrentFrame() / FPS;
  const cap = CAPTIONS.find(([a, b]) => t >= a - 0.005 && t < b - 0.005);
  if (!cap) return null;
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", pointerEvents: "none" }}>
      <div
        style={{
          // caixa medida no original: y 972–1057, margem interna de 20 px
          position: "absolute",
          top: 972,
          height: 85,
          padding: "0 20px",
          borderRadius: 10,
          background: "rgba(0, 0, 0, 0.65)",
          color: "#fff",
          fontFamily: INTER,
          fontSize: 42,
          fontWeight: 400,
          lineHeight: "80px",
          whiteSpace: "nowrap",
        }}
      >
        {cap[2]}
      </div>
    </AbsoluteFill>
  );
};

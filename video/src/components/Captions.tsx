import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { CAPTIONS, FPS } from "../timeline";
import { INTER } from "../theme";

/** Legenda queimada no estilo do original: caixa escura translúcida, Inter. */
export const Captions: React.FC = () => {
  const t = useCurrentFrame() / FPS;
  const cap = CAPTIONS.find(([a, b]) => t >= a && t < b);
  if (!cap) return null;
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", pointerEvents: "none" }}>
      <div
        style={{
          marginBottom: 1080 - 1056,
          height: 84,
          display: "flex",
          alignItems: "center",
          padding: "0 22px",
          borderRadius: 10,
          background: "rgba(22, 22, 30, 0.86)",
          color: "#fff",
          fontFamily: INTER,
          fontSize: 38,
          fontWeight: 400,
          letterSpacing: "-0.005em",
          whiteSpace: "nowrap",
        }}
      >
        {cap[2]}
      </div>
    </AbsoluteFill>
  );
};

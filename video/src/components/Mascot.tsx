import React from "react";
import { MASCOT_HEAD } from "../assets/traced";
import { Traced } from "./Traced";

/** Cabeça do mascote como adesivo (vetorizada do original), centrada numa caixa size×size. */
export const MascotHead: React.FC<{ size: number; style?: React.CSSProperties; shadow?: boolean }> = ({
  size,
  style,
  shadow = true,
}) => (
  <div style={{ width: size, height: size, display: "flex", justifyContent: "center", ...style }}>
    <Traced
      svg={MASCOT_HEAD}
      height={size}
      width={size}
      style={{
        filter: shadow ? `drop-shadow(0 ${size * 0.035}px ${size * 0.05}px rgba(30,10,60,0.17))` : undefined,
      }}
    />
  </div>
);



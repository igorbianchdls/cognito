import React from "react";
import { MASCOT_BUST, MASCOT_HEAD, MUSTACHE } from "../assets/traced";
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

/** Mascote em busto (com pescoço), usado na cena "So let's see Parker in action". */
export const MascotBust: React.FC<{ height: number; style?: React.CSSProperties }> = ({ height, style }) => (
  <Traced svg={MASCOT_BUST} height={height} width={(height * 1602) / 2268} style={style} />
);

/** Ícone de app amarelo com o bigode. */
export const AppIcon: React.FC<{ size: number; style?: React.CSSProperties }> = ({ size, style }) => (
  <div
    style={{
      width: size,
      height: size,
      borderRadius: size * 0.2,
      background: `linear-gradient(180deg, #F1CB1F 0%, #F4D84A 100%)`,
      border: `${size * 0.035}px solid #FBF4DE`,
      boxShadow: `0 ${size * 0.04}px 0 #E9DDBD, 0 ${size * 0.08}px ${size * 0.12}px rgba(40,20,80,0.25), inset 0 ${-size * 0.04}px ${size * 0.08}px rgba(160,110,0,0.18)`,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      ...style,
    }}
  >
    <Traced
      svg={MUSTACHE}
      width={size * 0.66}
      fill="#0E0E0E"
      stroke="#FBF4DE"
      strokeWidth={1500}
      style={{ filter: `drop-shadow(0 ${size * 0.025}px ${size * 0.025}px rgba(90,60,0,0.35))` }}
    />
  </div>
);

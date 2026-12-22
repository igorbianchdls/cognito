import React from "react";
import { AbsoluteFill } from "remotion";
import { C } from "../theme";

/**
 * Fundo quadriculado. Tudo medido no original: `cell` é o lado do quadrado e (`x`, `y`)
 * um cruzamento de linhas na tela; as casas "ímpares" a partir dele usam a cor `b`.
 * Com `fade`, só o centro mostra o xadrez (máscara radial exp(-(r/fade)^2.9)).
 */
export const Checker: React.FC<{
  a?: string;
  b?: string;
  cell?: number;
  x?: number;
  y?: number;
  fade?: number;
  style?: React.CSSProperties;
}> = ({ a = C.purple, b = C.purpleLight, cell = 66, x = 960, y = 540, fade, style }) => {
  const mask = fade
    ? `radial-gradient(circle ${fade * 1.8}px at 50% 50%, ${Array.from({ length: 13 }, (_, i) => `rgba(0,0,0,${Math.exp(-Math.pow((i / 12) * 1.8, 2.9)).toFixed(3)}) ${((i / 12) * 100).toFixed(1)}%`).join(", ")})`
    : undefined;
  return (
    <AbsoluteFill style={{ backgroundColor: a, ...style }}>
      <AbsoluteFill
        style={{
          backgroundImage: `conic-gradient(${b} 25%, transparent 0 50%, ${b} 0 75%, transparent 0)`,
          backgroundSize: `${cell * 2}px ${cell * 2}px`,
          backgroundPosition: `${x % (cell * 2)}px ${y % (cell * 2)}px`,
          maskImage: mask,
          WebkitMaskImage: mask,
        }}
      />
    </AbsoluteFill>
  );
};

export const Fill: React.FC<{ color: string; style?: React.CSSProperties }> = ({ color, style }) => (
  <AbsoluteFill style={{ backgroundColor: color, ...style }} />
);

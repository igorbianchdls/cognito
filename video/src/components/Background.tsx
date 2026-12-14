import React from "react";
import { AbsoluteFill } from "remotion";
import { C } from "../theme";

/** Fundo quadriculado sutil, usado nas cenas roxas e amarelas. */
export const Checker: React.FC<{
  a?: string;
  b?: string;
  cell?: number;
  offsetX?: number;
  offsetY?: number;
  style?: React.CSSProperties;
}> = ({ a = C.purple, b = C.purpleDark, cell = 66, offsetX = 0, offsetY = 0, style }) => (
  <AbsoluteFill
    style={{
      backgroundColor: a,
      backgroundImage: `conic-gradient(${b} 25%, transparent 0 50%, ${b} 0 75%, transparent 0)`,
      backgroundSize: `${cell * 2}px ${cell * 2}px`,
      backgroundPosition: `${offsetX}px ${offsetY}px`,
      ...style,
    }}
  />
);

export const Fill: React.FC<{ color: string; style?: React.CSSProperties }> = ({ color, style }) => (
  <AbsoluteFill style={{ backgroundColor: color, ...style }} />
);

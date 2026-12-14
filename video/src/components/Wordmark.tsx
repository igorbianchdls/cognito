import React from "react";
import { C, DISPLAY } from "../theme";

const extrude = (depth: number, color: string, stroke: string) => {
  const parts: string[] = [];
  for (let i = 1; i <= depth; i++) parts.push(`${i * 0.55}px ${i}px 0 ${i === depth ? stroke : color}`);
  parts.push(`${depth * 0.55 + 2}px ${depth + 2}px 0 ${stroke}`);
  return parts.join(", ");
};

/**
 * Letreiro amarelo com contorno escuro e extrusão marrom (estilo "Parker").
 * `letterStyle` permite animar cada letra separadamente.
 */
export const Wordmark: React.FC<{
  text: string;
  size: number;
  italic?: boolean;
  letterStyle?: (i: number, n: number) => React.CSSProperties;
  style?: React.CSSProperties;
}> = ({ text, size, italic, letterStyle, style }) => {
  const depth = Math.max(3, Math.round(size * 0.07));
  const letters = [...text];
  return (
    <div
      style={{
        fontFamily: DISPLAY,
        fontSize: size,
        lineHeight: 1,
        color: C.wordYellow,
        WebkitTextStroke: `${size * 0.045}px ${C.wordStroke}`,
        paintOrder: "stroke fill",
        textShadow: extrude(depth, C.wordShadow, C.wordStroke),
        whiteSpace: "pre",
        display: "flex",
        transform: italic ? "skewX(-10deg)" : undefined,
        ...style,
      }}
    >
      {letters.map((ch, i) => (
        <span key={i} style={{ display: "inline-block", ...(letterStyle?.(i, letters.length) ?? {}) }}>
          {ch}
        </span>
      ))}
    </div>
  );
};

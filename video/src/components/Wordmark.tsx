import React from "react";
import { C, DISPLAY } from "../theme";
import { WORDMARK } from "../assets/traced";
import { Traced } from "./Traced";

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
  if (text === "Parker" && !italic) return <ParkerMark size={size} letterStyle={letterStyle} style={style} />;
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

// Cortes entre as letras do letreiro vetorizado, em unidades do viewBox (x de 108 a 3232).
const VB_X = 108;
const VB_W = 3124;
const CUTS = [108, 756, 1271, 1660, 2232, 2728, 3232];

/**
 * Logo "Parker" vetorizado do original. Cada letra é uma cópia recortada (clip-path),
 * então `letterStyle` anima as letras separadamente sem perder o desenho original.
 */
const ParkerMark: React.FC<{
  size: number;
  letterStyle?: (i: number, n: number) => React.CSSProperties;
  style?: React.CSSProperties;
}> = ({ size, letterStyle, style }) => {
  const w = size * 3;
  const h = (w * 948) / VB_W;
  const pct = (x: number) => ((x - VB_X) / VB_W) * 100;
  const n = CUTS.length - 1;
  return (
    <div style={{ position: "relative", width: w, height: h, ...style }}>
      {Array.from({ length: n }, (_, i) => {
        // sobreposição de ~0,4% evita frestas de antialias entre os recortes
        const l = i === 0 ? -5 : pct(CUTS[i]) - 0.4;
        const r = i === n - 1 ? -5 : 100 - pct(CUTS[i + 1]) - 0.4;
        const cx = (pct(CUTS[i]) + pct(CUTS[i + 1])) / 2;
        const ls = letterStyle?.(i, n) ?? {};
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              inset: 0,
              clipPath: `inset(-20% ${r}% -20% ${l}%)`,
              transformOrigin: `${cx}% 70%`,
              ...ls,
            }}
          >
            <Traced svg={WORDMARK} width={w} height={h} />
          </div>
        );
      })}
    </div>
  );
};

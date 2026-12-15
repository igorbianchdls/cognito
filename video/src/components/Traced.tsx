import React from "react";
import type { TracedSvg } from "../assets/traced";

/** Desenha um SVG vetorizado (camadas de cor) inline, nítido em qualquer escala. */
export const Traced: React.FC<{
  svg: TracedSvg;
  width?: number | string;
  height?: number | string;
  style?: React.CSSProperties;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
}> = ({ svg, width, height, style, fill, stroke, strokeWidth }) => (
  <svg viewBox={svg.viewBox} width={width} height={height} style={{ overflow: "visible", display: "block", ...style }}>
    {svg.layers.map((l, i) => (
      <g key={i} transform={l.transform}>
        <path
          d={l.d}
          fill={fill ?? l.fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinejoin="round"
          paintOrder="stroke"
        />
      </g>
    ))}
  </svg>
);

import React from "react";
import { C } from "../theme";

const HAIR =
  "M46 122 C26 100 22 70 36 50 C40 30 58 16 80 18 C88 6 108 2 124 8 C140 2 162 8 172 24 C190 36 196 62 186 84 C190 100 182 112 170 114 L166 106 C150 90 120 86 100 92 C78 98 60 104 52 128 Z";
const FACE =
  "M50 100 C44 136 50 168 76 188 C98 204 128 202 148 184 C162 170 168 150 168 128 L170 98 C140 84 92 82 50 100 Z";
const MUSTACHE =
  "M66 166 C76 150 98 150 109 160 C120 150 142 150 152 164 C157 172 151 179 143 174 C134 167 121 170 109 172 C97 170 84 166 76 174 C69 180 61 173 66 166 Z";

const HeadShapes: React.FC<{ stroke?: string; strokeWidth?: number; fillOverride?: string }> = ({
  stroke = C.ink,
  strokeWidth = 5,
  fillOverride,
}) => (
  <>
    {/* orelha */}
    <path d="M164 118 C182 108 190 126 182 140 C176 150 166 152 162 146" fill={fillOverride ?? C.sticker} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" />
    <path d="M168 128 C176 126 178 134 172 140" fill="none" stroke={stroke} strokeWidth={strokeWidth - 1.5} strokeLinecap="round" />
    <path d={FACE} fill={fillOverride ?? C.sticker} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
    <path d={HAIR} fill={fillOverride ?? C.ink} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
    {!fillOverride && (
      <>
        {/* faixas brancas na lateral do cabelo */}
        <path d="M140 74 L172 84" stroke={C.sticker} strokeWidth={4} strokeLinecap="round" />
        <path d="M144 86 L168 94" stroke={C.sticker} strokeWidth={4} strokeLinecap="round" />
        {/* sobrancelhas */}
        <path d="M62 116 C72 106 88 106 98 114" fill="none" stroke={C.ink} strokeWidth={8} strokeLinecap="round" />
        <path d="M118 110 C128 100 144 102 152 112" fill="none" stroke={C.ink} strokeWidth={8} strokeLinecap="round" />
        {/* olhos: piscando + aberto */}
        <path d="M68 130 C76 124 88 124 94 130" fill="none" stroke={C.ink} strokeWidth={5} strokeLinecap="round" />
        <path d="M122 126 C130 120 142 120 148 128" fill="none" stroke={C.ink} strokeWidth={5} strokeLinecap="round" />
        <circle cx={136} cy={130} r={4.5} fill={C.ink} />
        {/* nariz */}
        <path d="M108 122 C102 138 100 150 110 154" fill="none" stroke={C.ink} strokeWidth={5} strokeLinecap="round" />
        <path d={MUSTACHE} fill={C.ink} />
        {/* boca e queixo */}
        <path d="M96 182 C104 186 114 186 120 182" fill="none" stroke={C.ink} strokeWidth={4} strokeLinecap="round" />
      </>
    )}
  </>
);

/** Cabeça do mascote como adesivo (contorno creme grosso + sombra). */
export const MascotHead: React.FC<{ size: number; style?: React.CSSProperties; shadow?: boolean }> = ({
  size,
  style,
  shadow = true,
}) => (
  <svg
    viewBox="0 0 220 220"
    width={size}
    height={size}
    style={{
      overflow: "visible",
      filter: shadow ? `drop-shadow(0 ${size * 0.03}px ${size * 0.05}px rgba(0,0,0,0.25))` : undefined,
      ...style,
    }}
  >
    <g transform="translate(4 4)">
      {/* borda do adesivo */}
      <HeadShapes stroke={C.sticker} strokeWidth={26} fillOverride={C.sticker} />
      <HeadShapes />
    </g>
  </svg>
);

/** Mascote em busto (com pescoço), usado na cena "So let's see Parker in action". */
export const MascotBust: React.FC<{ height: number; style?: React.CSSProperties }> = ({ height, style }) => (
  <svg viewBox="0 0 220 300" height={height} width={(height * 220) / 300} style={{ overflow: "visible", ...style }}>
    <path d="M78 180 L74 300 L150 300 L146 176 Z" fill={C.sticker} stroke={C.ink} strokeWidth={5} />
    <path d="M100 236 C98 246 102 252 108 254" fill="none" stroke={C.ink} strokeWidth={4} strokeLinecap="round" />
    <g transform="translate(4 4)">
      <HeadShapes />
    </g>
  </svg>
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
    <svg viewBox="0 0 200 120" width={size * 0.66} style={{ overflow: "visible", filter: `drop-shadow(0 ${size * 0.02}px ${size * 0.02}px rgba(0,0,0,0.25))` }}>
      <path
        d="M14 96 C6 70 28 48 52 56 C62 34 88 26 104 40 C122 18 160 14 182 30 C200 44 194 70 172 78 C150 86 128 80 112 86 C96 92 82 108 58 110 C38 112 20 108 14 96 Z"
        fill={C.ink}
        stroke="#FBF4DE"
        strokeWidth={10}
        strokeLinejoin="round"
        paintOrder="stroke"
      />
    </svg>
  </div>
);

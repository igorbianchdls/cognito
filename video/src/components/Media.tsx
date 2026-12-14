import React from "react";
import { Img, staticFile } from "remotion";
import { INTER } from "../theme";
import { rng } from "../util";

const PALETTES = [
  ["#c9a98f", "#6b4a3a"],
  ["#a8b8c8", "#3d4a5c"],
  ["#d8c3a5", "#8a6a4a"],
  ["#b5c99a", "#4d5e3a"],
  ["#e2b6b0", "#7a4a48"],
  ["#c4b7d9", "#4e3f6e"],
  ["#9fc4c9", "#2f5a60"],
  ["#d9cfc1", "#5c5248"],
  ["#e7c79a", "#8c5e2a"],
  ["#bfbfbf", "#404040"],
];

/**
 * Mídia de um anúncio/foto. Sem `src`, desenha um placeholder (gradiente + silhueta)
 * com cor estável por `seed`. Para usar mídia real, coloque o arquivo em public/media
 * e passe src="media/arquivo.jpg".
 */
export const Media: React.FC<{
  seed: number;
  src?: string;
  label?: string;
  labelColor?: string;
  person?: boolean;
  style?: React.CSSProperties;
}> = ({ seed, src, label, labelColor = "#fff", person = true, style }) => {
  const r = rng(seed * 7919 + 13);
  const [light, dark] = PALETTES[Math.floor(r() * PALETTES.length)];
  const angle = Math.floor(r() * 360);
  const px = 35 + r() * 30;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        background: `linear-gradient(${angle}deg, ${light}, ${dark})`,
        ...style,
      }}
    >
      {src ? (
        <Img src={staticFile(src)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      ) : person ? (
        <svg viewBox="0 0 100 160" preserveAspectRatio="xMidYMax slice" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
          <ellipse cx={px} cy={62} rx={17} ry={21} fill={dark} opacity={0.55} />
          <path d={`M${px - 38} 160 C${px - 34} 104 ${px + 34} 104 ${px + 38} 160 Z`} fill={dark} opacity={0.55} />
        </svg>
      ) : null}
      {label && (
        <div
          style={{
            position: "absolute",
            top: "14%",
            left: "8%",
            right: "8%",
            textAlign: "center",
            fontFamily: INTER,
            fontWeight: 700,
            fontSize: "1em",
            lineHeight: 1.15,
          }}
        >
          <span
            style={{
              background: labelColor,
              color: labelColor === "#fff" ? "#111" : "#fff",
              padding: "0.15em 0.35em",
              borderRadius: "0.2em",
              boxDecorationBreak: "clone",
              WebkitBoxDecorationBreak: "clone",
            }}
          >
            {label}
          </span>
        </div>
      )}
    </div>
  );
};

/** Card vertical (9:16) de vídeo, como os UGC do original. */
export const PhoneCard: React.FC<{
  w: number;
  h?: number;
  seed: number;
  label?: string;
  labelColor?: string;
  radius?: number;
  tint?: number;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ w, h, seed, label, labelColor, radius, tint = 0, style, children }) => (
  <div
    style={{
      position: "absolute",
      width: w,
      height: h ?? w * 1.75,
      borderRadius: radius ?? w * 0.07,
      overflow: "hidden",
      boxShadow: `0 ${w * 0.04}px ${w * 0.1}px rgba(0,0,0,0.22)`,
      fontSize: w * 0.075,
      ...style,
    }}
  >
    <Media seed={seed} label={label} labelColor={labelColor} />
    {tint > 0 && (
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: `linear-gradient(180deg, rgba(140,120,230,${tint}) 0%, rgba(140,120,230,0) 45%, rgba(140,120,230,${tint * 0.9}) 100%)`,
        }}
      />
    )}
    {children}
  </div>
);

import React from "react";
import { Img, staticFile, useCurrentFrame } from "remotion";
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

// Recortes reais tirados dos quadros do vídeo original (public/media).
const UGC = Array.from({ length: 11 }, (_, i) => `media/ugc${String(i).padStart(2, "0")}.jpg`);
const FACES = Array.from({ length: 12 }, (_, i) => `media/face${String(i).padStart(2, "0")}.jpg`);

export type MediaKind = "ugc" | "face" | "placeholder";

/** Clipes curtos dos cards do original (sequências de JPG em media/clips/<nome>). */
export const CLIP_FRAMES = 33;
export const clipSrc = (name: string, frame: number) =>
  `media/clips/${name}/${String(((Math.floor(frame) % CLIP_FRAMES) + CLIP_FRAMES) % CLIP_FRAMES).padStart(3, "0")}.jpg`;

/** Escolhe uma imagem do acervo de forma estável pelo seed. */
export const pickMedia = (seed: number, kind: MediaKind) => {
  if (kind === "placeholder") return undefined;
  const pool = kind === "face" ? FACES : UGC;
  const r = rng(seed * 104729 + 7);
  r();
  return pool[Math.floor(r() * pool.length)];
};

/**
 * Mídia de um anúncio/foto. Sem `src`, usa um recorte real do acervo (`kind`) escolhido
 * pelo `seed`; os recortes UGC já trazem o texto do vídeo, então o `label` só é
 * desenhado no modo placeholder ou com `forceLabel`.
 */
export const Media: React.FC<{
  seed: number;
  src?: string;
  label?: string;
  labelColor?: string;
  person?: boolean;
  kind?: MediaKind;
  forceLabel?: boolean;
  /** nome de um clipe em media/clips: o card "toca" em loop */
  clip?: string;
  /** quadro da cena em que o clipe começa; fora dele segura o primeiro/último quadro */
  clipStart?: number;
  style?: React.CSSProperties;
}> = ({ seed, src: srcProp, label: labelProp, labelColor = "#fff", person = true, kind = "ugc", forceLabel, clip, clipStart, style }) => {
  const frame = useCurrentFrame();
  const src = clip ? clipSrc(clip, clipStart === undefined ? frame : Math.min(CLIP_FRAMES - 1, Math.max(0, frame - clipStart))) : srcProp ?? pickMedia(seed, kind);
  const label = src && !forceLabel ? undefined : labelProp;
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
  src?: string;
  kind?: MediaKind;
  clip?: string;
  /** quadro da cena em que o clipe começa; fora dele segura o primeiro/último quadro */
  clipStart?: number;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ w, h, seed, label, labelColor, radius, tint = 0, src, kind, clip, clipStart, style, children }) => (
  <div
    style={{
      position: "absolute",
      width: w,
      height: h ?? w * 1.75,
      borderRadius: radius ?? w * 0.07,
      overflow: "hidden",
      // sombra em duas camadas: contato curta + difusa longa
      boxShadow: `0 ${w * 0.008}px ${w * 0.02}px rgba(20,10,40,0.14), 0 ${w * 0.06}px ${w * 0.16}px rgba(20,10,40,0.2)`,
      fontSize: w * 0.075,
      ...style,
    }}
  >
    <Media seed={seed} label={label} labelColor={labelColor} src={src} kind={kind} clip={clip} clipStart={clipStart} />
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

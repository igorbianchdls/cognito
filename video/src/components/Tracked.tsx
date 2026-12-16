import React from "react";
import { Img, staticFile } from "remotion";

/**
 * Câmera rastreada do original. `scripts/track.py` acha, quadro a quadro, a homografia
 * que leva a "placa" (a tela no espaço de um quadro de referência, com margem) para a
 * tela do vídeo. Aqui ela vira um matrix3d: o conteúdo filho, desenhado em coordenadas
 * da placa, anda exatamente como a câmera do original (inclusive perspectiva).
 */
export type Track = { t0: number; fps: number; margin: number; w: number; h: number; H: (number[] | null)[] };

const valid = (tr: Track, k: number, dir: 1 | -1) => {
  let i = Math.max(0, Math.min(tr.H.length - 1, k));
  while (i >= 0 && i < tr.H.length && !tr.H[i]) i += dir;
  if (i < 0 || i >= tr.H.length) return null;
  return i;
};

export const trackH = (tr: Track, t: number): number[] => {
  const x = (t - tr.t0) * tr.fps;
  const a = valid(tr, Math.floor(x), -1) ?? valid(tr, Math.floor(x), 1)!;
  const b = valid(tr, Math.ceil(x), 1) ?? a;
  const ha = tr.H[a]!;
  const hb = tr.H[b]!;
  const u = b === a ? 0 : Math.min(1, Math.max(0, (x - a) / (b - a)));
  return ha.map((v, i) => v + (hb[i] - v) * u);
};

/** Ponto da placa -> tela. */
export const trackPoint = (tr: Track, t: number, x: number, y: number) => {
  const h = trackH(tr, t);
  const w = h[6] * x + h[7] * y + h[8];
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
};

export const Tracked: React.FC<{ track: Track; t: number; children?: React.ReactNode; style?: React.CSSProperties }> = ({ track, t, children, style }) => {
  const h = trackH(track, t);
  const m = [h[0], h[3], 0, h[6], h[1], h[4], 0, h[7], 0, 0, 1, 0, h[2], h[5], 0, h[8]];
  return (
    <div style={{ position: "absolute", left: 0, top: 0, width: track.w, height: track.h, transformOrigin: "0 0", transform: `matrix3d(${m.join(",")})`, ...style }}>
      {children}
    </div>
  );
};

/** A placa (tela limpa extraída do original) inteira. */
export const Plate: React.FC<{ name: string; track: Track }> = ({ name, track }) => (
  <Img src={staticFile(`media/plates/${name}.jpg`)} style={{ position: "absolute", left: 0, top: 0, width: track.w, height: track.h }} />
);

/** Um recorte retangular da placa, para animar uma parte da tela separadamente. */
export const PlatePart: React.FC<{ name: string; track: Track; x: number; y: number; w: number; h: number; style?: React.CSSProperties }> = ({ name, track, x, y, w, h, style }) => (
  <div style={{ position: "absolute", left: x, top: y, width: w, height: h, backgroundImage: `url(${staticFile(`media/plates/${name}.jpg`)})`, backgroundSize: `${track.w}px ${track.h}px`, backgroundPosition: `${-x}px ${-y}px`, ...style }} />
);

const mul = (a: number[], b: number[]) => {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};
const inv = (m: number[]) => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), Cc = d * h - e * g;
  const det = a * A + b * B + c * Cc;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), Cc, -(a * h - b * g), a * e - b * d].map((v) => v / det);
};
export const toCss = (h: number[]) => `matrix3d(${[h[0], h[3], 0, h[6], h[1], h[4], 0, h[7], 0, 0, 1, 0, h[2], h[5], 0, h[8]].join(",")})`;

/**
 * Câmera do original relativa a um quadro de referência: leva o que está na tela em `tref`
 * para onde a câmera do original o levou em `t`. `base` (3x3) posiciona o layout próprio
 * sobre a tela do original em `tref`.
 */
export const trackRelative = (tr: Track, t: number, tref: number, base: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1]) =>
  mul(mul(trackH(tr, t), inv(trackH(tr, tref))), base);

import React from "react";
import { AbsoluteFill, Easing, Img, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { Tracked, Track } from "../components/Tracked";
import { C } from "../theme";
import FAN from "../track/fan.json";
import PL from "../track/pill.json";
import { kf } from "../util";
import { useT } from "./common";

export const PILL: [number, number] = [17.3, 21.533];

const KF = (k: number, ks: number[], vs: number[]) => kf(k, ks, vs, Easing.linear);
const rgb = (c: number[]) => `rgb(${c.join(",")})`;

/**
 * Comprimido 3D: `pill.json` traz, por quadro, centro/raio, a rotação 3x3 e a luz medida
 * na face e na borda. A espessura é uma pilha de elipses ao longo da normal.
 */
const DEPTH = 0.255;
const SLICES = 26;
const Coin: React.FC<{ k: number }> = ({ k }) => {
  const x = Math.min(PL.p.length - 1.001, Math.max(0, k - PL.k0));
  const i = Math.floor(x);
  const u = x - i;
  const near = u < 0.5 ? i : i + 1;
  const mix = (a: number[], b: number[]) => a.map((v, j) => v + (b[j] - v) * u);
  const [cx, cy, r] = mix(PL.p[i], PL.p[i + 1]);
  // entre dois quadros a rotação é interpolada; em saltos grandes (perfil) fica o mais próximo
  const dot = PL.m[i].reduce((s, v, j) => s + v * PL.m[i + 1][j], 0);
  const m = dot > 2 ? mix(PL.m[i], PL.m[i + 1]) : PL.m[near];
  const n = [m[2], m[5], m[8]];
  const sg = n[2] > 0 ? 1 : -1;
  const at = (d: number) => `matrix(${[m[0] * sg, m[3] * sg, m[1], m[4], cx + n[0] * d * r, cy + n[1] * d * r].join(",")})`;
  const disc: React.CSSProperties = { position: "absolute", left: -r, top: -r, width: r * 2, height: r * 2, borderRadius: "50%", transformOrigin: "50% 50%" };
  const [fa, fc] = PL.f[near] as [number, number[][]];
  const [sv, sc] = PL.s[near] as [number[], number[][]];
  // direção da luz da borda (na tela) levada para o sistema local da fatia
  const det = m[0] * m[4] - m[1] * m[3] || 1e-3;
  const lx = ((m[4] * sv[0] - m[1] * sv[1]) / det) * sg;
  const ly = (-m[3] * sv[0] + m[0] * sv[1]) / det;
  const stops = (c: number[][]) => c.map((v, j) => `${rgb(v)} ${((j + 0.5) / c.length) * 100}%`).join(", ");
  // gradiente em uma direção da tela = gradiente local ao longo do vetor transposto
  const gx = (m[0] * sv[0] + m[3] * sv[1]) * sg;
  const gy = m[1] * sv[0] + m[4] * sv[1];
  const side = `linear-gradient(${90 + (Math.atan2(gy, gx) * 180) / Math.PI}deg, ${stops(sc)})`;
  void lx;
  void ly;
  return (
    <AbsoluteFill style={{ filter: `drop-shadow(0 ${r * 0.05}px ${r * 0.06}px rgba(70,60,90,0.24))` }}>
      {Array.from({ length: SLICES }, (_, j) => (
        <div key={j} style={{ ...disc, background: side, transform: at(sg * DEPTH * (-0.5 + j / SLICES)) }} />
      ))}
      <div style={{ ...disc, background: `linear-gradient(${90 + fa}deg, ${stops(fc)})`, transform: at((sg * DEPTH) / 2) }}>
        <Img src={staticFile("media/scentless.png")} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      </div>
    </AbsoluteFill>
  );
};

/** Halo amarelo: um anel gaussiano que se expande e some (raio e força medidos). */
const Halo: React.FC<{ k: number }> = ({ k }) => {
  const R = KF(k, [563, 567, 569, 571, 573, 576, 580, 584, 588, 592, 596, 600, 606, 610, 618], [0, 0, 50, 95, 170, 255, 345, 470, 560, 645, 710, 780, 865, 925, 1040]);
  const a = KF(k, [562.5, 564, 567, 571, 573, 576, 580, 584, 588, 592, 596, 600, 606, 610, 618], [0, 0.25, 0.7, 0.76, 0.72, 0.65, 0.57, 0.48, 0.38, 0.3, 0.24, 0.2, 0.12, 0.09, 0]);
  const s = KF(k, [564, 567, 573, 580, 592, 606], [60, 62, 66, 78, 105, 115]);
  if (a <= 0) return null;
  const stops = Array.from({ length: 25 }, (_, i) => (i * 1240) / 24).concat(R, R + s * 0.5, Math.max(0, R - s * 0.5), R + s, Math.max(0, R - s)).sort((p, q) => p - q);
  return (
    <AbsoluteFill
      style={{ background: `radial-gradient(circle at 960px 540px, ${stops.map((d) => `rgba(237,222,136,${(a * Math.exp(-((d - R) ** 2) / (2 * s * s))).toFixed(4)}) ${d}px`).join(", ")})` }}
    />
  );
};

/** Ponto de luz que vaza pela borda esquerda do primeiro card. */
const Spark: React.FC<{ k: number }> = ({ k }) => {
  const x = KF(k, [571, 576, 582, 584, 588, 592, 598], [905, 900, 895, 886, 866, 868, 866]);
  const y = KF(k, [571, 576, 582, 584, 588, 592, 598], [522, 527, 535, 535, 495, 458, 447]);
  const a = KF(k, [570, 573, 580, 590, 594, 600], [0, 0.5, 1, 0.95, 0.7, 0]);
  if (a <= 0) return null;
  return <AbsoluteFill style={{ opacity: a, background: `radial-gradient(circle at ${x}px ${y}px, rgba(255,253,226,1) 0, rgba(255,250,190,0.95) 34px, rgba(253,240,140,0.6) 66px, rgba(248,232,140,0.2) 102px, rgba(248,232,140,0) 140px)` }} />;
};

/** Do fundo para a frente, como no original. */
const ORDER = ["tallow", "sandals", "drink", "fishnet", "forehead", "pilates", "thigh", "guitar", "feels", "bottle"] as const;
const Card: React.FC<{ name: (typeof ORDER)[number]; k: number }> = ({ name, k }) => {
  const tr = FAN[name] as Track;
  const k0 = Math.round(tr.t0 * 30);
  if (k < k0 - 0.5) return null;
  const f = Math.min(k0 + tr.H.length - 1, Math.max(k0, Math.round(k)));
  // o primeiro card nasce como o próprio comprimido e vira retângulo
  const rad = name === "pilates" ? KF(k, [568, 569, 570, 571, 573, 576], [128, 118, 105, 60, 36, 22]) : 21;
  return (
    <Tracked track={tr} t={k / 30} style={{ borderRadius: name === "pilates" && k < 571 ? `${rad}px / ${rad * 1.75}px` : rad, overflow: "hidden", boxShadow: "0 6px 14px rgba(60,48,90,0.16)" }}>
      <Img src={staticFile(`media/fan/${name}_${f}.jpg`)} style={{ width: 256, height: 448, display: "block" }} />
    </Tracked>
  );
};

/** 0:17 — o comprimido gira, encolhe num halo de luz e vira um leque de dez anúncios. */
export const PillScene: React.FC = () => {
  const k = useT(PILL[0]) * 30;
  return (
    <AbsoluteFill>
      <Fill color={C.beige} />
      <Halo k={k} />
      <Spark k={k} />
      {k >= 521.5 && k < 567.6 && <Coin k={k} />}
      {k >= 567.5 && ORDER.map((n) => <Card key={n} name={n} k={k} />)}
    </AbsoluteFill>
  );
};

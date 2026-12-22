import React from "react";
import { AbsoluteFill, Easing, Img, staticFile } from "remotion";
import { Checker } from "../components/Background";
import LG from "../track/logos.json";
import { kf } from "../util";
import { useT } from "./common";

export const LOGOS: [number, number] = [7.9, 15.8];

const KF = (k: number, ks: number[], vs: number[]) => kf(k, ks, vs, Easing.linear);

/**
 * Bloco do ícone em 3D. Para cada quadro, `logos.json` traz a matriz 3x4 da câmera
 * (colunas: eixo x, eixo y, normal, centro) estimada a partir da face amarela do original;
 * a espessura é uma pilha de fatias cor de creme ao longo da normal.
 */
const DEPTH = 110;
const Tile: React.FC<{ k: number }> = ({ k }) => {
  const v = LG.tile.v;
  const p = Math.min(v.length - 1.001, Math.max(0, k - LG.tile.k0));
  const i = Math.floor(p);
  const m = v[i].map((a, j) => a + (v[i + 1][j] - a) * (p - i));
  const css = (d: number) => {
    const c = [0, 1, 2].map((r) => m[r * 4 + 3] + m[r * 4 + 2] * d - 250 * (m[r * 4] + m[r * 4 + 1]));
    return `matrix3d(${[m[0], m[4], 0, m[8], m[1], m[5], 0, m[9], 0, 0, 1, 0, c[0], c[1], 0, c[2]].join(",")})`;
  };
  const base: React.CSSProperties = { position: "absolute", left: 0, top: 0, width: 500, height: 500, borderRadius: 58, transformOrigin: "0 0" };
  return (
    <>
      {Array.from({ length: 23 }, (_, n) => (
        <div key={n} style={{ ...base, background: "#f5eedd", transform: css(DEPTH * (1 - n / 22)) }} />
      ))}
      <Img src={staticFile("media/logo_tile.jpg")} style={{ ...base, transform: css(0) }} />
    </>
  );
};

/** Bolhas: nome do recorte, centro (px em 10,5 s) e quadro em que estoura na tela. */
const RING: [string, number, number, number][] = [
  ["parlor", 511, 361, 264.6], ["audien", 661, 892, 264.6], ["legends", 1260, 892, 264.6], ["mars", 1260, 185, 265.6], ["lume", 1110, 9, 266.8], ["sofia", 1561, 538, 267.4],
  ["gruns", 660, 185, 271.6], ["anaconda", 62, 537, 271.6], ["mandoR", 1860, 538, 272.2], ["saalt", 1561, 892, 273.4], ["synchro", 1560, 185, 277.4], ["bauheimat", 211, 360, 279.4],
  ["gains", 1410, 362, 279.4], ["scratch", 361, 538, 280.6], ["top", 810, 9, 283], ["bellissima", 1709, 362, 283.4], ["mando", 510, 716, 287], ["dicks", 1408, 716, 287],
  ["light", 810, 1069, 290], ["dedoles", 361, 185, 293.2], ["elevate", 1110, 1069, 293], ["helper", 210, 714, 296.4], ["stxnd", 1710, 715, 296.4],
];
const HERO = new Set(["gruns", "lume", "legends"]);
/** As três que ficam: quadro, x, y e raio do centro medidos no original. */
const TRIO: { n: string; name: string; v: number[][]; shine: number[] }[] = [
  {
    n: "gruns", name: "GrunsG", shine: [341, 344, 349, 358],
    v: [[341, 664, 190, 73], [342, 658, 197, 78], [343, 657, 210, 94], [344, 644, 228, 103], [345, 640, 253, 110], [346, 622, 298, 116], [347, 600, 341, 121], [348, 582, 374, 126], [349, 568, 401, 129], [350, 550, 423, 133], [352, 528, 455, 138], [354, 510, 478, 143], [356, 492, 495, 146], [358, 479, 506, 150], [360, 470, 515, 153], [362, 452, 523, 155], [365, 445, 530, 157], [368, 440, 534, 158], [375, 430, 537, 161], [405, 412, 539, 166], [435, 398, 540, 170.5], [471, 358, 540, 181], [476, 350, 540, 184]],
  },
  {
    n: "lume", name: "LumeG", shine: [366, 372, 378, 390],
    v: [[341, 1109, 11, 73], [342, 1109, 13, 75], [344, 1100, 22, 80], [345, 1096, 32, 94], [346, 1082, 55, 103], [347, 1064, 95, 110], [348, 1047, 148, 116], [349, 1025, 206, 121], [350, 1006, 257, 125], [352, 990, 331, 132], [354, 979, 382, 137], [356, 970, 418, 143], [358, 966, 447, 147], [360, 962, 472, 150], [362, 960, 496, 154], [365, 960, 512, 157], [368, 960, 523, 158], [375, 960, 533, 162], [405, 960, 538, 166], [435, 960, 538, 170.5], [471, 960, 538, 181], [476, 960, 538, 184]],
  },
  {
    n: "legends", name: "LegendsG", shine: [394, 401, 407, 420],
    v: [[341, 1257, 888, 73], [344, 1261, 893, 75], [345, 1266, 892, 80], [346, 1273, 888, 87], [347, 1284, 882, 95], [348, 1303, 869, 104], [349, 1328, 846, 112], [350, 1355, 810, 117], [352, 1405, 741, 126], [354, 1430, 689, 133], [356, 1448, 652, 139], [358, 1459, 625, 143], [360, 1470, 603, 147], [362, 1474, 583, 151], [365, 1480, 562, 156], [368, 1484, 552, 157], [375, 1489, 545, 161], [405, 1505, 541, 166], [435, 1521, 540, 170.5], [471, 1561, 540, 181], [476, 1569, 540, 184]],
  },
];

const Bubble: React.FC<{ src: string; x: number; y: number; r: number; age: number; opacity?: number; blur?: number; shine?: number }> = ({ src, x, y, r, age, opacity = 1, blur = 0, shine = 0 }) => {
  // nasce vazia (vidro com reflexo roxo) e o logo é revelado da esquerda para a direita
  const p = KF(age, [5, 17], [0.05, 1.45]);
  const img: React.CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%" };
  const m = `linear-gradient(100deg, #000 ${p * 100 - 42}%, transparent ${p * 100}%)`;
  return (
    <div style={{ position: "absolute", left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: "50%", overflow: "hidden", opacity, filter: blur > 0 ? `blur(${blur}px)` : undefined, boxShadow: `0 ${r * 0.07}px ${r * 0.14}px rgba(80,62,155,0.28)` }}>
      {age < 17 && <Img src={staticFile("media/logos/vazia.jpg")} style={img} />}
      <Img src={staticFile(`media/logos/${src}.jpg`)} style={{ ...img, maskImage: age < 17 ? m : undefined, WebkitMaskImage: age < 17 ? m : undefined }} />
      {age > 7 && age < 26 && <div style={{ ...img, background: "radial-gradient(circle at 72% 12%, rgba(255,255,255,0.85), rgba(214,196,255,0.45) 30%, rgba(160,130,240,0) 58%)", opacity: KF(age, [7, 11, 15, 26], [0, 0.8, 0.7, 0]) }} />}
      {age > 1 && age < 24 && <div style={{ ...img, borderRadius: "50%", boxShadow: `inset 0 0 ${r * 0.05}px ${r * 0.028}px rgba(255,255,255,0.85)`, opacity: KF(age, [1, 5, 16, 24], [0, 0.8, 0.7, 0]) }} />}
      {shine > 0 && <div style={{ ...img, borderRadius: "50%", background: "radial-gradient(circle at 68% 6%, rgba(236,226,255,0.8), rgba(178,150,250,0.6) 28%, rgba(150,120,235,0) 62%)", boxShadow: `inset 0 0 ${r * 0.05}px ${r * 0.025}px rgba(255,255,255,0.9)`, opacity: shine, mixBlendMode: "screen" }} />}
    </div>
  );
};

/** 0:08 — o ícone recua girando em 3D, solta uma onda e estoura as bolhas de clientes; 3 ficam. */
export const Logos: React.FC = () => {
  const t = useT(LOGOS[0]);
  const k = t * 30;
  const cell = KF(t, [9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5], [120.1, 117, 118.3, 124.9, 129, 132.75, 138]);
  const zoom = KF(k, [264, 266, 268, 270, 273, 276, 280, 285, 290, 297, 305, 315, 325, 338], [1.2, 1.17, 1.133, 1.114, 1.077, 1.061, 1.042, 1.032, 1.027, 1.019, 1.012, 1, 0.993, 0.985]);
  const rad = KF(k, [266, 268, 270, 273, 276, 280, 285, 300, 315, 335], [1.2, 1.15, 1.104, 1.054, 1.039, 1.022, 1.014, 1.0, 0.983, 0.97]) * 76;
  const icon = KF(k, [264, 265, 266, 267, 268, 269, 270, 272, 274, 276, 280, 285, 300, 310, 320, 330, 341], [486, 490, 514, 530, 538, 542, 546, 547, 545, 541, 530, 518, 513, 506, 502, 498, 498]);
  const iconA = KF(k, [340.6, 342, 343, 344, 345, 346, 347, 348, 349], [1, 0.72, 0.65, 0.57, 0.5, 0.38, 0.25, 0.12, 0]);
  const iconBlur = KF(k, [340.6, 342, 348], [0, 6, 15]);
  const wave = KF(k, [264, 267, 270, 273, 276, 280, 285], [300, 415, 570, 750, 940, 1170, 1420]);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: "rgb(122,109,186)" }} />
      <Checker a="rgb(122,109,186)" b="rgb(129,116,193)" cell={cell} x={960} y={540} fade={563} style={{ opacity: KF(k, [263.5, 268], [0, 1]) }} />
      {k > 263.5 && k < 286 && (
        <div style={{ position: "absolute", left: 960 - wave, top: 540 - wave * 0.98, width: wave * 2, height: wave * 1.96, borderRadius: wave * 0.42, border: `${KF(k, [264, 270, 285], [80, 105, 170])}px solid rgba(214,206,240,1)`, boxSizing: "border-box", filter: "blur(26px)", opacity: KF(k, [263.6, 264, 267, 270, 273, 276, 280, 285], [0, 0.55, 0.4, 0.34, 0.29, 0.22, 0.12, 0]), transform: `perspective(1600px) rotate(${KF(k, [268, 278], [0, -16])}deg) skewX(${KF(k, [268, 278], [0, -8])}deg)` }} />
      )}
      {RING.map(([n, x, y, k0], i) => {
        if (k < k0 - 1.2 || (HERO.has(n) && k >= 341) || k > 350) return null;
        const age = k - k0 + 1.2;
        const pop = KF(age, [0, 1.2, 2.4, 3.6, 5], [1.38, 1.2, 1.08, 1.02, 1]);
        // na saída cada bolha some no seu tempo, desfocando
        const o0 = 341.4 + ((i * 7) % 5) * 0.7;
        const out = HERO.has(n) ? 1 : KF(k, [o0, o0 + 6.5], [1, 0]);
        return <Bubble key={n} src={n} x={960 + (x - 960) * zoom} y={540 + (y - 540) * zoom} r={rad * pop} age={age} opacity={KF(age, [0, 4], [0.15, 1]) * out} blur={(1 - out) * 12} />;
      })}
      {k < 263.5 ? (
        <AbsoluteFill style={{ filter: k < 241 ? `blur(${KF(k, [237, 241], [9, 1])}px)` : undefined }}>
          <Tile k={k} />
        </AbsoluteFill>
      ) : iconA > 0 ? (
        <Img src={staticFile("media/logo_icon.jpg")} style={{ position: "absolute", left: 959 - icon / 2, top: 539.5 - icon / 2, width: icon, height: icon, borderRadius: icon * 0.115, opacity: iconA, filter: iconBlur > 0 ? `blur(${iconBlur}px)` : undefined }} />
      ) : null}
      {k >= 341 &&
        TRIO.map(({ n, name, v, shine }) => {
          const ks = v.map((r) => r[0]);
          const g = (j: number) => KF(k, ks, v.map((r) => r[j]));
          return <Bubble key={n} src={name} x={g(1)} y={g(2)} r={g(3) + 1.5} age={99} shine={KF(k, shine, [0, 0.85, 0.8, 0])} />;
        })}
    </AbsoluteFill>
  );
};

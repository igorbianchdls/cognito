import React from "react";
import { AbsoluteFill, Easing, Img, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { Plate, Tracked, Track } from "../components/Tracked";
import { C } from "../theme";
import TR from "../track/docs.json";
import { kf } from "../util";
import { useT } from "./common";

export const DOCS: [number, number] = [21.533, 26.7];

const KF = (k: number, ks: number[], vs: number[]) => kf(k, ks, vs, Easing.linear);
const A = TR.A as Track;
const B = TR.B as Track;
const WALL = TR.wall as Track;
const PHONE = TR.phone as Track;
const SHADOW = "drop-shadow(0 5px 9px rgba(90,84,70,0.16))";

/**
 * Folha que se desenrola: um corte diagonal anda do canto superior esquerdo ao inferior
 * direito. `c` vai de 0 (nada) a 2 (folha inteira); os cantos do corte são arredondados.
 */
const curl = (w: number, h: number, c: number, round = 0.2) => {
  if (c >= 1.995) return undefined;
  if (c <= 1) return `path("M0 0 L${w * c} 0 L0 ${h * c} Z")`;
  const u = c - 1;
  const r = Math.min(round, u * 0.9, (1 - u) * 0.9);
  const d = 1 - u;
  const e = Math.min(0.45, r / Math.max(d, 1e-3) / 1.2);
  // P = canto na borda direita; Q = canto na borda de baixo
  const p = [w, h * u];
  const q = [w * u, h];
  const mix = (m: number[], n: number[], t: number) => [m[0] + (n[0] - m[0]) * t, m[1] + (n[1] - m[1]) * t];
  const p1 = mix(p, q, e);
  const q1 = mix(q, p, e);
  return `path("M0 0 L${w} 0 L${w} ${p[1] - h * r} Q${p[0]} ${p[1]} ${p1[0]} ${p1[1]} L${q1[0]} ${q1[1]} Q${q[0]} ${q[1]} ${q[0] - w * r} ${h} L0 ${h} Z")`;
};
const mask = (b: number, soft: number): React.CSSProperties => {
  const m = `linear-gradient(180deg, #000 ${(b - soft) * 100}%, transparent ${(b + soft) * 100}%)`;
  return { maskImage: m, WebkitMaskImage: m };
};
/** Apagamento da folha na saída: o branco recua de baixo para cima (tempo relativo ao meio). */
const outEdge = (tau: number) => KF(tau, [-6, -4, -2, 0, 2, 4, 6, 8, 10], [1.12, 1, 0.85, 0.66, 0.36, 0.22, 0.1, 0.02, -0.12]);

/** Texto aparecendo de cima para baixo sobre o papel ainda em branco. */
const Ink: React.FC<{ b: number }> = ({ b }) => (b >= 1.25 ? null : <div style={{ position: "absolute", inset: 0, background: `linear-gradient(180deg, rgba(254,254,254,0) ${(b - 0.26) * 100}%, #fefefe ${(b + 0.05) * 100}%)` }} />);

const PageA: React.FC<{ k: number }> = ({ k }) => (
  <AbsoluteFill style={{ filter: SHADOW, opacity: KF(k, [682, 690], [1, 0]) }}>
    <Tracked track={A} t={k / 30}>
      <div style={{ position: "absolute", inset: 0, clipPath: curl(A.w, A.h, KF(k, [647, 648, 649, 650, 651, 652, 653, 654, 656, 658, 660], [0.98, 1.06, 1.17, 1.28, 1.42, 1.52, 1.6, 1.68, 1.84, 1.94, 2]), 0.3) }}>
        <Plate name="docA" track={A} />
        <Ink b={KF(k, [647, 648, 649, 650, 651, 652, 653, 654, 656, 658, 660], [0, 0.05, 0.12, 0.22, 0.4, 0.47, 0.52, 0.6, 0.8, 1.02, 1.26])} />
      </div>
    </Tracked>
  </AbsoluteFill>
);

const TOP = 90;
const PageB: React.FC<{ k: number }> = ({ k }) => {
  const c = KF(k, [673.4, 674, 675, 676, 677, 678, 679, 680, 681, 682, 683, 684, 686, 688, 690, 693], [0.55, 0.68, 0.85, 0.97, 1.06, 1.06, 1.12, 1.22, 1.36, 1.47, 1.56, 1.64, 1.76, 1.85, 1.92, 2]);
  const veil = KF(k, [673.4, 674, 675, 676, 677, 678, 679, 680], [0.12, 0.27, 0.4, 0.55, 0.7, 0.88, 1.05, 1.2]);
  const Y = (v: number) => TOP + v;
  const early = k < 677.5 ? `path("M0 ${TOP} Q${B.w * 0.75} ${Y(6)} ${B.w * 1.07} ${Y(-50 * KF(k, [674, 678], [1, 0.1]))} Q${B.w * 0.98} ${Y(B.h * c * 0.22)} ${B.w * 0.6} ${Y(B.h * c * 0.46)} L0 ${Y(B.h * c)} Z")` : undefined;
  return (
    <AbsoluteFill style={{ filter: SHADOW }}>
      <Tracked track={B} t={k / 30}>
        <div style={{ position: "absolute", left: 0, top: -TOP, width: B.w + 90, height: B.h + TOP, ...(veil < 1.15 ? mask((veil * B.h + TOP) / (B.h + TOP), 0.1) : {}) }}>
          <div style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", background: early ? "#fefefe" : undefined, clipPath: early }}>
            <div style={{ position: "absolute", left: 0, top: TOP, width: B.w, height: B.h, clipPath: k < 677.5 ? undefined : curl(B.w, B.h, c, 0.3) }}>
              <Plate name={k > 706 ? "docBs" : "docB"} track={B} />
              <Ink b={KF(k, [675, 676, 677, 678, 679, 680, 681, 682, 684, 686], [0, 0.06, 0.13, 0.2, 0.28, 0.42, 0.74, 0.9, 1.1, 1.26])} />
            </div>
          </div>
        </div>
      </Tracked>
    </AbsoluteFill>
  );
};

/** Parede: 9 x 4 folhas; quadro em que cada uma entra e sai, medidos no original. */
const COLS = Array.from({ length: 9 }, (_, i) => 4 + 213.3 * i);
const ROWS = [-14, 270, 555, 839];
const IN = [
  [732.7, 717.9, 732.7, 717.8, 724.3, 728.9, 723.6, 725.5, 722],
  [722, 728.9, 719.4, 733.9, 0, 723.1, 737.3, 724.7, 726],
  [722, 724.2, 726.2, 715.7, 729.7, 721, 729.7, 718.2, 724],
  [714, 716, 726, 714, 716, 730.5, 723.4, 719.7, 730.3],
];
const OUT = [
  [759.2, 751.8, 750.5, 757.8, 748.3, 754.7, 760.7, 754.2, 760.3],
  [752.5, 749.8, 760.3, 750.3, 751.5, 756.9, 759.4, 753.8, 750.5],
  [755.4, 757.3, 748.8, 748.1, 747.1, 759.1, 756.2, 752.1, 751.7],
  [754.6, 757.9, 748.2, 750.7, 757.6, 763.9, 756.8, 761.5, 760.7],
];
const PW = 193;
const PH = 250;
const PAD = 9;
const Wall: React.FC<{ k: number; b?: boolean }> = ({ k, b }) => (
  <Tracked track={WALL} t={k / 30}>
    {ROWS.map((y, r) =>
      COLS.map((x, c) => {
        const a = r === 1 && c === 4 ? 99 : k - IN[r][c] + 2;
        const o = k - OUT[r][c];
        if ((b && r === 1 && c === 4) || a < -4.4 || o > 10) return null;
        // as primeiras folhas crescem devagar; as demais surgem quase inteiras
        const slow = IN[r][c] < 722;
        const s = slow ? KF(a, [-4.4, -3.4, -1.4, 0.6, 2.6, 4.6, 6.6], [0.12, 0.27, 0.5, 0.78, 0.91, 0.97, 1]) : KF(a, [-3.4, -1, -0.3, 1, 2], [0.1, 0.27, 0.5, 0.97, 1]);
        const cut = slow ? KF(a, [-4.4, -3.4, -1.4, 0.6, 2.6, 4.6, 6.6, 8.6, 10.6, 12.6], [0.6, 0.75, 0.95, 1.2, 1.35, 1.5, 1.65, 1.78, 1.9, 2]) : KF(a, [-3.4, -0.3, 1, 2, 3.7, 5, 7, 10], [0.7, 1, 1.22, 1.38, 1.6, 1.73, 1.87, 2]);
        const p = cut < 1.995 ? 0 : PAD;
        return (
          <div key={`${r}-${c}`} style={{ position: "absolute", left: x, top: y, width: PW, height: PH, transform: s < 1 ? `scale(${s})` : undefined, opacity: KF(a, [-4.4, -3, 3], [0.4, 0.75, 1]), ...(o > -6 ? mask(outEdge(o), 0.1) : {}) }}>
            <div
              style={{
                position: "absolute",
                left: -p,
                top: -p,
                width: PW + p * 2,
                height: PH + p * 2,
                clipPath: curl(PW, PH, cut, 0.16),
                backgroundImage: `url(${staticFile("media/plates/wall.jpg")})`,
                backgroundSize: "2100px 1200px",
                backgroundPosition: `${-(x + 90 - p)}px ${-(y + 60 - p)}px`,
              }}
            />
          </div>
        );
      }),
    )}
  </Tracked>
);

const Phone: React.FC<{ k: number }> = ({ k }) => (
  <AbsoluteFill style={{ filter: "drop-shadow(0 10px 14px rgba(60,50,40,0.22))" }}>
    <Tracked track={PHONE} t={k / 30} style={{ borderRadius: 30, overflow: "hidden" }}>
      <Img src={staticFile(`media/phone/${Math.min(801, Math.max(753, Math.round(k)))}.jpg`)} style={{ width: PHONE.w, height: PHONE.h, display: "block" }} />
    </Tracked>
  </AbsoluteFill>
);

/** A primeira folha ainda dobrada, cruzando a tela (dois quadros). */
const FOLD: [number, string][] = [
  [646, "M405 -10 L404 176 L128 280 C190 440 300 700 350 880 Q366 960 352 1090 L392 1090 L1145 -10 Z"],
  [647, "M500 -10 L500 384 L408 416 C440 560 492 680 494 780 L486 960 L460 1090 L522 1090 L1280 -10 Z"],
];

/** 0:21 — roteiro que se desenrola, troca de página, parede de documentos e um único anúncio. */
export const Docs: React.FC = () => {
  const k = useT(DOCS[0]) * 30;
  const fold = k < 647.5 ? FOLD[k < 646.5 ? 0 : 1] : null;
  return (
    <AbsoluteFill>
      <Fill color={C.beige} />
      {fold && (
        <svg width={1920} height={1080} style={{ position: "absolute", filter: SHADOW }}>
          <path d={fold[1]} fill="#fefefe" />
        </svg>
      )}
      {k >= 647.5 && k < 690 && <PageA k={k} />}
            {k >= 673.5 && k < 719.5 && <PageB k={k} />}
      {k >= 719.5 && k < 775 && <Wall k={k} />}
      {k >= 710 && k < 719.5 && <Wall k={k} b />}
      {k >= 752.6 && <Phone k={k} />}
    </AbsoluteFill>
  );
};

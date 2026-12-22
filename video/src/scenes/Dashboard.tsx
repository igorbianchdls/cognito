import React from "react";
import { AbsoluteFill, Easing, Img, staticFile } from "remotion";
import { Checker } from "../components/Background";
import { MascotTracked } from "../components/MascotTrack";
import { MascotHead } from "../components/Mascot";
import { Plate, Track, Tracked } from "../components/Tracked";
import CAM from "../track/camera.json";
import DASH_A from "../track/dasA.json";
import DASH_B from "../track/dasB.json";
import IG from "../track/integ.json";
import { kf } from "../util";
import { useT } from "./common";

export const DASHBOARD: [number, number] = [26.7, 29.24];
export const INTEGRATIONS: [number, number] = [29.24, 33.9];

const LIN = Easing.linear;
const KF = (k: number, ks: number[], vs: number[]) => kf(k, ks, vs, LIN);

/** Tampa da cor do fundo que some aos poucos: é assim que cada linha "aparece" na tela. */
export const Cover: React.FC<{ x: number; y: number; w: number; h: number; o: number; color?: string; skew?: number }> = ({ x, y, w, h, o, color = "#fdfdfe", skew = 0 }) =>
  o <= 0 ? null : (
    <div style={{ position: "absolute", left: x, top: y, width: w, height: h, background: color, opacity: o, transformOrigin: "0 0", transform: skew ? `skewY(${skew}deg)` : undefined }} />
  );

/** Linhas do plano fechado: [x, y do centro na borda esquerda, largura, altura, inclinação, início, fim, cor]. */
const SIDE = "#fafafd";
const ROWS_A: [number, number, number, number, number, number, number, string?][] = [
  [30, -104, 610, 176, 14, 800, 808, SIDE],
  [72, 68, 596, 156, 13.4, 806, 815, SIDE],
  [90, 160, 570, 100, 11, 812, 821, SIDE],
  [80, 275, 580, 105, 11, 815, 824, SIDE],
  [110, 390, 540, 105, 10.5, 819, 826, SIDE],
  [100, 500, 550, 100, 10, 820, 829, SIDE],
  [90, 615, 550, 100, 9, 824, 833, SIDE],
  [80, 725, 560, 100, 8, 826, 837, SIDE],
  [70, 845, 560, 100, 7, 829, 840, SIDE],
  [40, 975, 580, 110, 6, 835, 844, SIDE],
  [780, 155, 420, 148, 18, 811, 821],
  [780, 270, 1140, 123, 15, 817, 827],
  [780, 385, 1130, 163, 13, 824, 832],
  [780, 535, 1130, 158, 11, 827, 836],
  [780, 685, 1130, 153, 9.5, 830, 839],
  [780, 825, 1130, 153, 8.5, 833, 842],
  [780, 965, 1130, 168, 7.5, 837, 846],
];
/** Plano aberto: retângulos sobre a placa de 28,7 s. */
const ROWS_B: [number, number, number, number, number, number, string?][] = [
  [1480, 190, 190, 320, 845, 851],
  [500, 545, 1170, 44, 843, 848],
  [498, 590, 356, 152, 845, 851],
  [860, 590, 380, 152, 847, 853],
  [1244, 590, 410, 160, 850, 856],
  [495, 758, 1160, 44, 853, 860],
  [492, 806, 356, 114, 855, 861],
  [858, 812, 380, 108, 857, 863],
  [250, 490, 190, 130, 843, 849, SIDE],
  [250, 715, 190, 60, 850, 856, SIDE],
  [246, 776, 190, 70, 852, 858, SIDE],
  [242, 850, 190, 60, 855, 862, SIDE],
];

/** 0:26 — painel do app gira em 3D até ficar de frente e sai virando de lado. */
export const Dashboard: React.FC = () => {
  const t = useT(DASHBOARD[0]);
  const k = t * 30;
  const close = k < 843.6;
  return (
    <AbsoluteFill>
      <CamChecker t={Math.max(t, 28.96)} opacity={KF(k, [838, 850], [0, 1])} />
      <AbsoluteFill style={{ opacity: KF(k, [800.4, 802], [0, 1]), filter: k < 806 ? `blur(${KF(k, [801, 806], [8, 0])}px)` : k > 871 ? `blur(${KF(k, [871, 876], [0, 9])}px)` : undefined }}>
        {close ? (
          <Tracked track={DASH_A as Track} t={t}>
            <Plate name="dasA" track={DASH_A as Track} />
            <div style={{ position: "absolute", left: 80, top: 260, width: 2400, height: 2200, clipPath: "polygon(158px -120px, 2320px 600px, 2320px 2140px, -18px 2140px)" }}>
              {ROWS_A.map(([x, y, w, h, s, a, b, c], i) => (
                <Cover key={i} x={x} y={y - h / 2} w={w} h={h} skew={s} o={KF(k, [a, b], [1, 0])} color={c} />
              ))}
            </div>
          </Tracked>
        ) : (
          <Tracked track={DASH_B as Track} t={t}>
            <div style={{ position: "absolute", inset: 0, clipPath: "polygon(256px 110px, 1724px 36px, 1737px 960px, 224px 923px)" }}>
              <Plate name="dasB" track={DASH_B as Track} />
              {ROWS_B.map(([x, y, w, h, a, b, c], i) => (
                <Cover key={i} x={x} y={y} w={w} h={h} o={KF(k, [a, b], [1, 0])} color={c} />
              ))}
              {k > 871 && <div style={{ position: "absolute", inset: 0, background: "#fff", opacity: KF(k, [871, 875], [0, 0.95]) }} />}
            </div>
          </Tracked>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** Xadrez com a câmera medida (src/track/camera.json): tamanho da casa e cruzamento por quadro. */
export const CamChecker: React.FC<{ t: number; opacity?: number }> = ({ t, opacity = 1 }) => {
  const c = CAM.integ as { k0: number; v: number[][] };
  const p = Math.min(c.v.length - 1.001, Math.max(0, t * 30 - c.k0));
  const i = Math.floor(p);
  const [cell, x, y] = c.v[i].map((a, j) => a + (c.v[i + 1][j] - a) * (p - i));
  return (
    <AbsoluteFill style={{ background: "rgb(117,104,179)" }}>
      <Checker a="rgb(130,117,194)" b="rgb(126,113,192)" cell={cell} x={x} y={y} style={{ opacity }} />
    </AbsoluteFill>
  );
};

/** Cabos medidos no quadro parado (32,5 s): caminho, plugue [x, y, ângulo], início e fim do desenho. */
const WIRES: { n: string; d: string; plug: [number, number, number]; k: [number, number] }[] = [
  { n: "fb", d: "M954 384 C951 350 955 325 970 302 C985 282 995 275 995 258 C994 235 985 215 975 205 C965 195 959 188 958 175", plug: [958, 163, 0], k: [930, 941] },
  { n: "tt", d: "M1067 472 C1095 470 1125 464 1145 453 C1165 440 1170 415 1200 404 C1230 390 1245 400 1265 392 C1280 386 1285 382 1297 379", plug: [1307, 378, 90], k: [934.5, 944] },
  { n: "rd", d: "M999 635 C1005 655 1012 675 1030 687 C1050 700 1075 702 1090 720 C1103 736 1108 755 1130 768 C1155 780 1178 788 1192 812", plug: [1192, 826, 180], k: [938.5, 948.5] },
  { n: "yt", d: "M880 615 C855 627 842 640 840 665 C838 690 838 708 825 723 C800 755 760 760 745 775 C733 787 728 797 726 811", plug: [726, 823, 180], k: [942, 952] },
  { n: "meta", d: "M850 452 C838 436 824 428 808 428 C785 428 765 441 742 441 C715 441 700 420 680 402 C665 386 650 381 622 381", plug: [610, 382, -90], k: [946, 957] },
];
type Seq = { k0: number; v: number[][] };
const at = (s: Seq, k: number) => {
  const p = Math.min(s.v.length - 1.001, Math.max(0, k - s.k0));
  const i = Math.floor(p);
  return s.v[i].map((a, j) => a + (s.v[i + 1][j] - a) * (p - i));
};

/** 0:29 — mascote no centro; os ícones das fontes orbitam, assentam e recebem os cabos. */
export const Integrations: React.FC = () => {
  const t = useT(INTEGRATIONS[0]);
  const k = t * 30;
  const dyv = IG.dy.v;
  const q = Math.min(dyv.length - 1.001, Math.max(0, k - 0.15 - IG.dy.k0));
  const dy = dyv[Math.floor(q)] + (dyv[Math.floor(q) + 1] - dyv[Math.floor(q)]) * (q % 1);
  const white = k > 1005 ? at(IG.white as Seq, k - 0.2) : null;
  return (
    <AbsoluteFill>
      <CamChecker t={t} />
      <AbsoluteFill style={{ transform: `translateY(${dy}px)` }}>
        {k > 929 && (
          <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
            {WIRES.map(({ n, d, plug: [px, py, a], k: [k0, k1] }) => {
              const p = 1 - Math.pow(1 - KF(k, [k0 - 0.5, k1 - 0.5], [0, 1]), 1.5);
              if (p <= 0) return null;
              return (
                <g key={n}>
                  <path d={d} fill="none" stroke="#c4b8ee" strokeWidth={4} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - p} />
                  {/* a ponta avança pelo caminho como uma gota até virar o plugue */}
                  {p < 1 && <path d={d} fill="none" stroke="#cbc0f4" strokeWidth={15} strokeLinecap="round" pathLength={1} strokeDasharray="0.07 2" strokeDashoffset={-(p - 0.07)} />}
                  {p >= 1 && (
                    <g transform={`translate(${px} ${py}) rotate(${a})`}>
                      <rect x={-4} y={-15} width={7} height={6} fill="#e6d482" />
                      <rect x={-8.5} y={-11} width={17} height={22} rx={1.5} fill="#c9bcff" />
                      <path d="M-6 11 L6 11 L3 15 L-3 15 Z" fill="#c9bcff" />
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {WIRES.map(({ n, k: [, k1] }) => {
          const s = (IG.icons as Record<string, Seq>)[n];
          if (k < s.k0 - 0.5) return null;
          const [x, y, size] = at(s, k);
          return (
            <Img
              key={n}
              src={staticFile(`media/ig_${n}.jpg`)}
              style={{ position: "absolute", left: x - size / 2, top: y - size / 2, width: size, height: size, borderRadius: size * 0.075, boxShadow: `0 ${size * 0.03}px ${size * 0.08}px rgba(30,20,80,0.35)`, opacity: KF(k, [k1 - 1, k1, k1 + 3, k1 + 5], [1, 0.62, 0.75, 1]) }}
            />
          );
        })}
      </AbsoluteFill>
      {k < 880.5 ? (
        <div style={{ position: "absolute", left: 950 - 235, top: KF(k, [876.5, 878, 879, 880, 881], [900, 690, 610, 540, 505]) - 235, filter: `blur(${KF(k, [877, 878.5, 880.5], [14, 6, 0])}px)`, transform: `scaleX(${KF(k, [877, 881], [0.8, 1])}) scaleY(${KF(k, [877, 879, 880], [1.2, 1.05, 1])}) rotate(${KF(k, [878, 881], [-14, -4])}deg)`, opacity: KF(k, [876.6, 877.4], [0, 1]) }}>
          <MascotHead size={470} />
        </div>
      ) : (
        <div style={{ position: "absolute", inset: 0, transform: k > 985 ? `translateY(${dy}px)` : undefined }}>
          <MascotTracked t={Math.min(t, 985 / 30)} shadow={false} />
        </div>
      )}
      {white && <AbsoluteFill style={{ background: `linear-gradient(180deg, ${white.map((a, i) => `rgba(254,253,254,${a.toFixed(3)}) ${((i / (white.length - 1)) * 100).toFixed(1)}%`).join(", ")})` }} />}
    </AbsoluteFill>
  );
};

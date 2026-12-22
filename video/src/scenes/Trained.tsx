import React from "react";
import { Track, Tracked } from "../components/Tracked";
import ADS2 from "../track/ads2.json";
import SHELFCLIPS from "../track/shelfclips.json";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { cameraAt } from "../components/CameraTrack";
import { MascotTracked } from "../components/MascotTrack";
import { Checker, Fill } from "../components/Background";
import { C } from "../theme";
import { easeOut, kf } from "../util";
import { useT } from "./common";

export const SHELVES: [number, number] = [47.7, 52.2];
export const ADS_MANAGER: [number, number] = [52.18, 56.0];

/**
 * 0:47 — estantes de anúncios vencedores; o mascote passa comendo os cards.
 * Mundo em unidades do quadriculado (medido por contorno): colunas a cada 3,425, card 1,12 × 1,97.
 */
const SH_X = (c: number) => -8.57 + 3.425 * c;
const SH_Y = [-5.25, -1.26, 2.7];
const SHCLIPS = SHELFCLIPS as Record<string, number[]>;
// quadro em que cada card aparece (zigue-zague) e em que é comido
const SH_IN: number[][] = [
  [47.86, 47.78, 47.72, 47.66, 47.6, 47.55],
  [47.67, 47.74, 47.81, 47.89, 47.97, 48.05],
  [48.32, 48.22, 48.12, 48.05, 47.98, 47.92],
];
const SH_EAT: Record<string, number> = { "5_0": 1425, "4_0": 1436, "3_0": 1450, "2_0": 1463, "1_0": 1475, "0_0": 1488, "0_1": 1501, "1_1": 1514.6, "2_1": 1528, "3_1": 1542 };

export const Shelves: React.FC = () => {
  const t = useT(SHELVES[0]);
  const k = t * 30;
  const { cell: u, x: X, y: Y } = cameraAt("shelf", t);
  const wx = (v: number) => X + v * u;
  const wy = (v: number) => Y + v * u;
  // no mergulho, as estantes e as outras fileiras somem de um quadro para o outro
  const others = kf(k, [1516.4, 1517.6], [1, 0], (n) => n);
  const soft = kf(k, [1511, 1514, 1518, 1520], [0, 2.2, 3, 0], (n) => n);
  return (
    <AbsoluteFill style={{ filter: soft > 0.05 ? `blur(${soft}px)` : undefined }}>
      <Checker a={C.yellowDark} b={C.yellow} cell={u} x={X} y={Y} />
      {[-3.28, 0.75].map((y, i) => (
        <div key={i} style={{ position: "absolute", opacity: others, left: i === 0 ? wx(-6.14) : wx(-13), width: i === 0 ? 20 * u : 19.1 * u, top: wy(y - 0.115), height: 0.23 * u, borderRadius: 0.115 * u, background: "rgb(254,246,218)", boxShadow: `0 ${0.05 * u}px ${0.1 * u}px rgba(150,110,0,0.28)` }} />
      ))}
      {SH_Y.map((y, r) =>
        Array.from({ length: 6 }).map((_, c) => {
          const key = `${c}_${r}`;
          const enter = kf(t, [SH_IN[r][c], SH_IN[r][c] + 0.26], [0, 1], easeOut);
          const vis = r === 1 && (c < 4) ? 1 : others;
          if (enter <= 0 || vis <= 0) return null;
          const eat = SH_EAT[key] ?? 1e6;
          const e = (k - eat) / 5;
          const box = { position: "absolute" as const, left: wx(SH_X(c)), top: wy(y), width: 0, height: 0, opacity: vis };
          if (e >= 1) {
            const on = kf(k, [eat + 5, eat + 12], [0, 1]);
            return (
              <div key={key} style={{ ...box, opacity: on * vis }}>
                <div style={{ position: "absolute", left: -0.95 * u, top: -0.95 * u, width: 1.9 * u, height: 1.9 * u, borderRadius: "50%", background: "radial-gradient(circle, rgba(255,240,140,0.28), rgba(255,240,140,0) 65%)" }} />
                <div style={{ position: "absolute", left: -0.155 * u, top: -0.155 * u, width: 0.31 * u, height: 0.31 * u, borderRadius: "50%", background: "rgba(252,232,125,0.85)" }} />
              </div>
            );
          }
          const ks = SHCLIPS[key];
          let best = ks?.[0];
          if (ks) for (const q of ks) if (q <= k + 0.5) best = q;
          const w = 1.12 * u;
          const h = 1.97 * u;
          const g = Math.max(0, e);
          const s = (0.55 + 0.45 * enter) * (1 - 0.34 * g);
          return (
            <div key={key} style={{ ...box, zIndex: g > 0 ? 3 : undefined }}>
              <div style={{ position: "absolute", left: -w / 2, top: -h / 2, width: w, height: h, overflow: "hidden", opacity: enter * (1 - Math.max(0, g - 0.75) * 4), transform: `translate(${-0.05 * u * g}px, ${0.22 * u * g}px) rotate(${11 * g}deg) scale(${s})`, filter: g > 0 ? `brightness(${1 + 1.5 * g}) drop-shadow(0 0 ${0.08 * u}px rgba(255,255,255,0.9))` : undefined, boxShadow: `0 ${0.03 * u}px ${0.08 * u}px rgba(120,90,0,0.22)` }}>
                {best && <Img src={staticFile(`media/shelfclips/${key}/${best}.jpg`)} style={{ width: "100%", height: "100%", display: "block" }} />}
              </div>
            </div>
          );
        }),
      )}
      <MascotTracked t={t} />
    </AbsoluteFill>
  );
};


const LIN = (n: number) => n;
// linhas da tabela (recortes da placa): [posição inicial, posição final] e quadro em que surgem
const AD_ROWS = [6, 6, 6, 0, 1, 2, 3, 4, 5];
const ROW_H = 85.2;

/**
 * 0:52 — gerenciador de anúncios. A tela é uma placa plana (extraída do original quadro a quadro)
 * vista pela câmera rastreada; as três campanhas vencedoras saltam para o topo e as outras descem.
 */
export const AdsManager: React.FC = () => {
  const t = useT(ADS_MANAGER[0]);
  const k = t * 30;
  const slot = (r: number) => {
    // recuperado do original: posição de cada linha por quadro
    if (r === 0) return kf(k, [1602, 1605, 1607, 1608, 1610, 1611, 1613], [6.6, 4, 2.1, 1.1, 0.8, 0.3, 0], LIN);
    if (r === 1) return kf(k, [1604, 1606, 1607, 1608, 1610, 1611, 1613], [6.8, 4.6, 3.4, 2.15, 1.85, 1.35, 1], LIN);
    if (r === 2) return kf(k, [1605.5, 1608, 1610, 1611, 1613, 1615], [7, 4.4, 3.25, 2.6, 2.04, 2], LIN);
    return AD_ROWS[r] + kf(k, [1608, 1610, 1611, 1612, 1613, 1615, 1619, 1622], [0, 0.3, 0.85, 1.45, 1.75, 2.2, 2.8, 3], LIN);
  };
  const lift = (r: number) => (r > 2 ? 0 : kf(k, r === 2 ? [1601, 1605, 1621, 1631] : [1599, 1603, 1616, 1623], [0, 1, 1, 0], LIN));
  const move = (r: number) => (r > 2 ? 0 : kf(k, [1602 + 1.5 * r, 1604 + 1.5 * r, 1608 + 1.5 * r, 1611 + 1.5 * r], [0, 2.6, 2, 0], LIN));
  const base = staticFile("media/plates/ads_base.jpg");
  const rowsSrc = staticFile("media/plates/ads_rows.jpg");
  const headIn = kf(k, [1574, 1584], [0, 1], LIN);
  const headBlur = kf(k, [1575, 1581, 1587], [10, 6, 0], LIN);
  const order = [3, 4, 5, 6, 7, 8, 2, 1, 0];
  const mBlur = kf(k, [1668, 1671, 1675, 1679], [0, 7, 16, 26], LIN);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgb(248,238,240) 0%, rgb(234,239,247) 72%, rgb(226,236,248) 100%)" }} />
      <AbsoluteFill style={{ opacity: kf(k, [1577, 1592], [0, 1], LIN), background: "linear-gradient(180deg, rgb(248,240,242) 0%, #fff 34%)" }} />
      <Tracked track={ADS2 as Track} t={t} style={{ opacity: headIn }}>
        <div style={{ position: "absolute", inset: 0, backgroundImage: `url(${base})`, backgroundSize: "2520px 1700px", filter: headBlur > 0.2 ? `blur(${headBlur}px)` : undefined }} />
        {/* ícones da barra lateral surgem de cima para baixo */}
        {k < 1602 && <div style={{ position: "absolute", left: 296, top: 330, width: 74, height: 420, background: "rgb(253,250,252)", WebkitMaskImage: `linear-gradient(180deg, transparent ${kf(k, [1586, 1602], [-60, 400], LIN)}px, #000 ${kf(k, [1586, 1602], [20, 500], LIN)}px)`, maskImage: `linear-gradient(180deg, transparent ${kf(k, [1586, 1602], [-60, 400], LIN)}px, #000 ${kf(k, [1586, 1602], [20, 500], LIN)}px)` }} />}
        {order.map((r) => {
          const p = slot(r);
          if (r <= 2 && p > 6.5) return null;
          const o = r <= 2 ? 1 : kf(k, [1574 + 2.5 * AD_ROWS[r], 1582 + 2.5 * AD_ROWS[r]], [0, 1], LIN);
          const l = lift(r);
          const b = move(r);
          return (
            <div key={r} style={{ position: "absolute", left: 388, top: 587 + p * ROW_H, width: 2132, height: 86, opacity: o, backgroundImage: `url(${rowsSrc})`, backgroundSize: "2132px 774px", backgroundPosition: `0 ${-r * 86}px`, transformOrigin: "20% 50%", transform: `translate(${-14 * l}px, ${-7 * l}px) scale(${1 + 0.045 * l})`, boxShadow: l > 0.02 ? `0 ${3 + 22 * l}px ${6 + 30 * l}px rgba(40,45,60,${0.34 * l})` : undefined, filter: b > 0.2 ? `blur(${b}px)` : undefined }} />
          );
        })}
      </Tracked>
      <Fill color="rgb(236,226,190)" style={{ opacity: kf(k, [1565, 1571], [0.95, 0], LIN) }} />
      <div style={{ position: "absolute", inset: 0, transformOrigin: "1250px 520px", transform: k > 1673 ? `rotate(${kf(k, [1673, 1676, 1679], [0, 5, 20], LIN)}deg) scale(${kf(k, [1673, 1679], [1, 1.12], LIN)})` : undefined, filter: mBlur > 0.2 ? `blur(${mBlur}px)` : undefined }}>
        <MascotTracked t={t} />
      </div>
    </AbsoluteFill>
  );
};

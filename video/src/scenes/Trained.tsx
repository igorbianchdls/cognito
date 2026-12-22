import React from "react";
import { Track, toCss, trackRelative } from "../components/Tracked";
import ADS_TRACK from "../track/ads.json";
import SHELFCLIPS from "../track/shelfclips.json";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { cameraAt } from "../components/CameraTrack";
import { MascotTracked } from "../components/MascotTrack";
import { Checker, Fill } from "../components/Background";
import { MascotHead } from "../components/Mascot";
import { PhoneCard } from "../components/Media";
import { C, INTER } from "../theme";
import { easeInOut, easeOut, kf } from "../util";
import { useT } from "./common";

export const SHELVES: [number, number] = [47.7, 52.2];
export const ADS_MANAGER: [number, number] = [52.18, 55.95];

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


const ADS: [string, string, string, string, string, string][] = [
  ["TOF_UGC_Black_Model_01", "3.50", "$2,03", "$187,09", "$32,130.00", "1"],
  ["TOF_Product_Detail_03", "3.00", "$2,03", "$170,15", "$23,590.00", "2"],
  ["MOF_Study_Product_01", "2.64", "$2,03", "$150,03", "$21,180.00", "3"],
  ["MOF_Portrait_Denim_01", "1.21", "$49.95", "$45.00", "$1,370.00", "4"],
  ["TOF_Travel_Town_01", "1.18", "$54,03", "$50,03", "$1,370.00", "5"],
  ["MOF_Studio_Whitefit_02", "1.22", "$51.40", "$55.00", "$1,347.75", "6"],
  ["TOF_Routine_Hair_01", "1.09", "$43.85", "$25.00", "$980.30", "7"],
  ["MOF_Night_Concert_03", "1.33", "$58.20", "$75.00", "$1,365.90", "8"],
  ["MOF_Skincare_Cream_01", "1.26", "$47.10", "$40.00", "$1,120.45", "9"],
];

export const AdsTable: React.FC = () => (
  <div style={{ width: 1900, height: 1060, background: "#fff", fontFamily: INTER, color: "#1c1e21", display: "flex", position: "relative" }}>
    <div style={{ width: 70, borderRight: "1px solid #e4e6eb", display: "flex", flexDirection: "column", alignItems: "center", gap: 30, paddingTop: 70 }}>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} style={{ width: 26, height: 26, borderRadius: 6, border: `2.5px solid ${i === 1 ? "#1877f2" : "#606770"}` }} />
      ))}
    </div>
    <div style={{ flex: 1, padding: "14px 20px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 15, color: "#606770" }}>
        <b style={{ color: "#1c1e21", fontSize: 20 }}>Ads</b>
        <span>Opportunity Score ▾</span>
        <div style={{ flex: 1 }} />
        <span>Updated 10 minutes ago</span>
        <span>Review and publish</span>
      </div>
      <div style={{ height: 40, border: "1px solid #ccd0d5", borderRadius: 8, margin: "14px 0", display: "flex", alignItems: "center", paddingLeft: 14, color: "#8a8d91", fontSize: 15 }}>
        Search by name, ID or metrics
      </div>
      <div style={{ display: "flex", gap: 10, fontSize: 16 }}>
        {["Campaigns", "Ad sets", "Ads"].map((x, i) => (
          <div key={x} style={{ padding: "10px 26px", border: "1px solid #e4e6eb", borderBottom: "none", borderRadius: "8px 8px 0 0", color: i === 2 ? "#1877f2" : "#1c1e21", background: i === 2 ? "#fff" : "#f5f6f7" }}>
            {x}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 12, padding: "14px 0", borderTop: "1px solid #e4e6eb", alignItems: "center" }}>
        <div style={{ background: "#2e9e4f", color: "#fff", padding: "9px 20px", borderRadius: 6, fontWeight: 600 }}>+ Create</div>
        <div style={{ border: "1px solid #ccd0d5", padding: "8px 16px", borderRadius: 6 }}>Duplicate</div>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} style={{ width: 38, height: 38, border: "1px solid #ccd0d5", borderRadius: 6 }} />
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "50px 110px 420px 200px 160px 170px 170px 200px", fontSize: 16, borderTop: "1px solid #e4e6eb" }}>
        {["", "Off/On", "Ad", "Delivery", "Frequency", "Cost per result", "Budget", "Amount spent"].map((h) => (
          <div key={h} style={{ padding: "14px 8px", fontWeight: 600, borderBottom: "1px solid #e4e6eb" }}>{h}</div>
        ))}
        {ADS.map(([name, freq, cpr, budget, spent, seed]) => (
          <React.Fragment key={name}>
            <div style={{ padding: "18px 8px", borderBottom: "1px solid #f0f1f3" }}>
              <div style={{ width: 20, height: 20, border: "1.5px solid #bec3c9", borderRadius: 4 }} />
            </div>
            <div style={{ padding: "18px 8px", borderBottom: "1px solid #f0f1f3" }}>
              <div style={{ width: 44, height: 24, borderRadius: 12, background: "#dbe7fb", position: "relative" }}>
                <div style={{ position: "absolute", right: 2, top: 2, width: 20, height: 20, borderRadius: 10, background: "#1c1e21" }} />
              </div>
            </div>
            <div style={{ padding: "10px 8px", borderBottom: "1px solid #f0f1f3", display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{ position: "relative", width: 34, height: 48, borderRadius: 3, overflow: "hidden" }}>
                <PhoneCard w={34} h={48} seed={Number(seed) + 300} radius={3} style={{ position: "absolute" }} />
              </div>
              {name}
            </div>
            <div style={{ padding: "18px 8px", borderBottom: "1px solid #f0f1f3", color: "#606770" }}>
              <span style={{ color: "#31a24c" }}>●</span> Ad set On
            </div>
            <div style={{ padding: "18px 8px", borderBottom: "1px solid #f0f1f3" }}>{freq}</div>
            <div style={{ padding: "18px 8px", borderBottom: "1px solid #f0f1f3" }}>{cpr}</div>
            <div style={{ padding: "18px 8px", borderBottom: "1px solid #f0f1f3" }}>
              {budget}
              <div style={{ fontSize: 12, color: "#8a8d91" }}>daily</div>
            </div>
            <div style={{ padding: "18px 8px", borderBottom: "1px solid #f0f1f3" }}>{spent}</div>
          </React.Fragment>
        ))}
      </div>
    </div>
  </div>
);

/** 0:52 — gerenciador de anúncios: a câmera inclina e passeia pela tabela com o mascote por cima. */
export const AdsManager: React.FC = () => {
  const t = useT(ADS_MANAGER[0]);
  const keys = [52.18, 52.5, 53.0, 53.5, 54.0, 54.5, 55.0, 55.95];
  const tableIn = kf(t, [52.35, 52.6], [0, 1]);
  // câmera do original rastreada (src/track/ads.json); o layout da tabela foi alinhado à tela
  // do original em 55,6 s (escala 1,166 e deslocamento medidos nos cabeçalhos e linhas)
  const cam = toCss(trackRelative(ADS_TRACK as Track, t, 55.6, [1.166, 0, 86, 0, 1.166, 121, 0, 0, 1]));
  const mS = kf(t, [52.18, 52.3, 52.6], [0.5, 1.05, 1], easeOut);
  // no fim o mascote desvia para a direita e voa em direção à câmera (medido no original)
  // mascote medido no original; no fim desvia para a direita e voa em direção à câmera
  const MT = [52.18, 52.7, 53.5, 54.0, 54.6, 55.2, 55.6, 55.75, 55.86, 55.95];
  const mx = kf(t, MT, [1220, 1240, 1380, 1380, 1360, 1400, 1580, 1800, 1320, 1150], easeInOut);
  const my = kf(t, MT, [545, 560, 440, 440, 600, 640, 660, 640, 510, 480], easeInOut);
  const mSize = kf(t, MT, [400, 400, 410, 410, 420, 430, 440, 470, 900, 1400], easeInOut);
  const mBlur = kf(t, [55.64, 55.86, 55.95], [0, 8, 16]);
  return (
    <AbsoluteFill>
      <Fill color={C.beige} />
      <AbsoluteFill style={{ opacity: tableIn }}>
        <div style={{ position: "absolute", left: 0, top: 0, transformOrigin: "0 0", transform: cam }}>
          <div style={{ position: "absolute", left: 10, top: 10 }}>
            <AdsTable />
          </div>
        </div>
      </AbsoluteFill>
      <div style={{ position: "absolute", left: mx - mSize / 2, top: my - mSize / 2, transform: `scale(${mS}) rotate(${Math.sin(t * 2.4) * 4}deg)` }}>
        <MascotHead size={mSize} style={{ filter: `blur(${mBlur}px)` }} />
      </div>
    </AbsoluteFill>
  );
};

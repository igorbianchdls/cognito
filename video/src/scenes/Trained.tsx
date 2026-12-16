import React from "react";
import { Track, toCss, trackRelative } from "../components/Tracked";
import ADS_TRACK from "../track/ads.json";
import { AbsoluteFill } from "remotion";
import { Checker, Fill } from "../components/Background";
import { MascotHead } from "../components/Mascot";
import { PhoneCard } from "../components/Media";
import { C, INTER } from "../theme";
import { easeInOut, easeOut, kf } from "../util";
import { useT } from "./common";

export const SHELVES: [number, number] = [47.7, 52.2];
export const ADS_MANAGER: [number, number] = [52.18, 55.95];

/** 0:47 — prateleiras amarelas cheias de anúncios vencedores; câmera passeia até o mascote. */
// recortes dos cards das estantes extraídos do original (scratchpad shelf.py)
const SHELF_CROPS = ["r0c2", "r0c3", "r0c4", "r0c5", "r1c2", "r1c3", "r1c6", "r1c7"];

export const Shelves: React.FC = () => {
  const t = useT(SHELVES[0]);
  // câmera medida no original pelos cards (passo de 372 px no mundo, card 120x213):
  // quase sem zoom até 50,2 s, só passeio horizontal; depois mergulha num card da linha do meio
  const K = [47.7, 47.8, 48.2, 48.7, 49.2, 49.7, 50.2, 50.5, 51.2, 51.7, 52.2];
  const s = kf(t, K, [1.12, 1.08, 0.98, 0.968, 0.978, 0.993, 1.024, 1.07, 1.93, 3.43, 3.55], easeInOut);
  const fx = kf(t, K, [150, 246, 631, 609, 525, 473, 457, 465, 590, 729, 690], easeInOut);
  const fy = kf(t, K, [540, 540, 540, 540, 540, 540, 540, 542, 541, 504, 450], easeInOut);
  // no original as estantes e os outros cards somem durante o mergulho; só o card focado fica
  const others = kf(t, [50.55, 50.85], [1, 0]);
  const focus = kf(t, [51.55, 51.8], [1, 0]);
  const enter = kf(t, [47.7, 47.85], [0, 1], easeOut);
  // mascote em coordenadas de tela (medido)
  const MT = [47.7, 47.8, 48.2, 48.7, 49.2, 49.7, 50.2, 50.5, 51.2, 51.7, 52.2];
  const mx = kf(t, MT, [1800, 1660, 1430, 1010, 610, 244, 200, 340, 720, 1250, 1220], easeInOut);
  const my = kf(t, MT, [60, 100, 115, 126, 125, 123, 484, 540, 540, 620, 545], easeInOut);
  const ms = kf(t, MT, [260, 260, 230, 220, 240, 245, 260, 280, 380, 400, 400], easeInOut);
  const ROWS = [11, 445, 872];
  const shelvesY = [312, 760];
  return (
    <AbsoluteFill>
      <Checker a={C.yellow} b={C.yellowDark} cell={70} offsetX={-fx * 0.3} />
      <div
        style={{
          position: "absolute",
          width: 3000,
          height: 1300,
          left: 0,
          top: 0,
          transformOrigin: "0 0",
          transform: `translate(${960 - fx * s}px, ${540 - fy * s + (1 - enter) * 300}px) scale(${s})`,
        }}
      >
        {shelvesY.map((y, i) => (
          <div key={i} style={{ position: "absolute", opacity: others, left: i === 0 ? -200 : -1400, top: y, width: 2700, height: 24, borderRadius: 12, background: "#FFF6D6", boxShadow: "0 6px 10px rgba(150,110,0,0.25)" }} />
        ))}
        {ROWS.map((y, r) =>
          Array.from({ length: 11 }).map((_, k) => {
            const c = k - 4;
            const crop = SHELF_CROPS.includes(`r${r}c${c + 3}`) ? `media/shelf/r${r}c${c + 3}.jpg` : undefined;
            const seed = r * 10 + k + 100;
            return <PhoneCard key={`${r}-${c}`} w={120} h={213} seed={seed} src={crop} radius={4} style={{ left: 372 * c, top: y, opacity: r === 1 && c === 2 ? focus : others }} />;
          }),
        )}
      </div>
      <div style={{ position: "absolute", left: mx - ms / 2, top: my - ms / 2, transform: `rotate(${Math.sin(t * 3) * 6}deg)` }}>
        <MascotHead size={ms} />
      </div>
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

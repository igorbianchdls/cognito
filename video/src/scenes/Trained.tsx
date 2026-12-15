import React from "react";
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
export const Shelves: React.FC = () => {
  const t = useT(SHELVES[0]);
  const keys = [47.7, 48.0, 49.5, 50.0, 50.5, 51.0, 51.6, 52.2];
  const s = kf(t, keys, [0.75, 1.0, 1.05, 1.35, 1.75, 1.85, 1.9, 2.4], easeInOut);
  const fx = kf(t, keys, [1300, 1200, 1050, 900, 1100, 1350, 1750, 1950], easeInOut);
  const fy = kf(t, keys, [700, 560, 540, 600, 590, 580, 580, 560], easeInOut);
  const enter = kf(t, [47.7, 47.95], [0, 1], easeOut);
  const mx = kf(t, [47.7, 48.5, 49.5, 50.0, 50.6, 51.2, 51.8], [1700, 1395, 1500, 900, 760, 1520, 1990], easeInOut);
  const my = kf(t, [47.7, 48.5, 49.5, 50.0, 50.6], [-40, 90, 60, 510, 555], easeInOut);
  const rows = [150, 540, 960];
  const shelvesY = [330, 765];
  return (
    <AbsoluteFill>
      <Checker a={C.yellow} b={C.yellowDark} cell={70} offsetX={-fx * 0.3} />
      <div
        style={{
          position: "absolute",
          width: 3000,
          height: 1300,
          transformOrigin: "0 0",
          transform: `translate(${960 - fx * s}px, ${540 - fy * s + (1 - enter) * 300}px) scale(${s})`,
        }}
      >
        {shelvesY.map((y, i) => (
          <div key={i} style={{ position: "absolute", left: i === 0 ? 300 : -200, top: y, width: 2700, height: 14, borderRadius: 7, background: "#FFF6D6", boxShadow: "0 6px 10px rgba(150,110,0,0.25)" }} />
        ))}
        {rows.map((y, r) =>
          Array.from({ length: 8 }).map((_, c) => {
            const x = -60 + c * 375 + (r === 1 ? 0 : 0);
            const seed = r * 10 + c + 100;
            return <PhoneCard key={`${r}-${c}`} w={120} seed={seed} label={seed % 3 === 0 ? "I have bad and good news" : undefined} radius={4} style={{ left: x, top: y - 105 }} />;
          }),
        )}
        <div style={{ position: "absolute", left: mx - 110, top: my - 110, transform: `rotate(${Math.sin(t * 3) * 6}deg)` }}>
          <MascotHead size={220} />
        </div>
      </div>
      <AbsoluteFill style={{ background: "radial-gradient(circle at 70% 30%, rgba(255,255,230,0.25), rgba(255,255,230,0) 40%)" }} />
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
  const s = kf(t, keys, [0.9, 0.95, 1.25, 1.85, 1.75, 1.25, 1.02, 1.0], easeInOut);
  const rz = kf(t, keys, [0, 0, -4, -6, -5, -2, 0, 0], easeInOut);
  const ry = kf(t, keys, [0, 0, 12, 18, 14, 6, 0, 0], easeInOut);
  const rx = kf(t, keys, [0, 0, 8, 14, 12, 6, 0, 0], easeInOut);
  const tx = kf(t, keys, [0, 0, 120, 420, 380, 120, 0, 0], easeInOut);
  const ty = kf(t, keys, [0, 0, 60, 160, 120, 40, 0, 0], easeInOut);
  const mS = kf(t, [52.18, 52.3, 52.6], [0.5, 1.05, 1], easeOut);
  // no fim o mascote desvia para a direita e voa em direção à câmera (medido no original)
  const mx = kf(t, [52.18, 52.6, 53.5, 55.0, 55.42, 55.64, 55.86, 55.95], [1230, 1275, 1200, 1320, 1290, 1800, 1320, 1150], easeInOut);
  const my = kf(t, [52.18, 52.6, 53.5, 55.0, 55.42, 55.64, 55.86, 55.95], [400, 390, 330, 420, 540, 560, 510, 480], easeInOut);
  const mSize = kf(t, [52.18, 52.6, 53.5, 54.5, 55.0, 55.42, 55.64, 55.86, 55.95], [490, 480, 520, 480, 420, 430, 470, 900, 1400], easeInOut);
  const mBlur = kf(t, [55.64, 55.86, 55.95], [0, 8, 16]);
  return (
    <AbsoluteFill>
      <Fill color={C.beige} />
      <AbsoluteFill style={{ perspective: 2400, opacity: tableIn }}>
        <div style={{ position: "absolute", left: 10, top: 10, transform: `translate(${tx}px, ${ty}px) scale(${s}) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)`, transformOrigin: "40% 30%" }}>
          <AdsTable />
        </div>
      </AbsoluteFill>
      <div style={{ position: "absolute", left: mx - mSize / 2, top: my - mSize / 2, transform: `scale(${mS}) rotate(${Math.sin(t * 2.4) * 4}deg)` }}>
        <MascotHead size={mSize} style={{ filter: `blur(${mBlur}px)` }} />
      </div>
    </AbsoluteFill>
  );
};

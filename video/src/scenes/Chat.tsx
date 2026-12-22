import React from "react";
import { AbsoluteFill, Easing, Img, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { Cursor } from "../components/Icons";
import CH from "../track/chat.json";
import { INTER } from "../theme";
import { kf } from "../util";
import { useT } from "./common";

export const CHAT: [number, number] = [33.4, 42.2];

const KF = (k: number, ks: number[], vs: number[]) => kf(k, ks, vs, Easing.linear);
const TEXT = "Hey Parker, what are 5 viral ads I could make this week?";
const CAM = CH as { k0: number; v: number[][]; typed: number[] };

/** Câmera medida: [altura da caixa, x do botão, y do centro da caixa]. O mundo usa a altura da caixa como unidade. */
const cam = (k: number) => {
  const p = Math.min(CAM.v.length - 1, Math.max(0, k - CAM.k0));
  const i = Math.min(CAM.v.length - 2, Math.floor(p));
  return CAM.v[i].map((a, j) => a + (CAM.v[i + 1][j] - a) * (p - i));
};

// cursor: quadro, x, y da ponta, rotação, escala
const CUR = [
  [1166, 1420, 1090, 42, 1], [1168, 1456, 984, 36, 1], [1172, 1631, 870, 23, 1], [1176, 1688, 799, 14, 1], [1180, 1712, 733, 9, 1],
  [1184, 1693, 667, 5, 1], [1188, 1660, 624, 2, 1], [1192, 1612, 595, 0, 1], [1194, 1598, 594, 0, 0.92], [1196, 1586, 594, 0, 0.84], [1200, 1574, 604, 0, 0.88],
  [1204, 1560, 634, 0, 1], [1208, 1546, 686, 0, 1.05], [1212, 1537, 818, 0, 1.12], [1215, 1515, 1040, 0, 1.2], [1217, 1505, 1240, 0, 1.25],
];
// seta do botão em diâmetros: quadro, ponta, y das asas, meia largura, base
const ARROW = [
  [1216, -0.19, 0.0, 0.205, 0.2], [1218, -0.17, 0.02, 0.205, 0.205], [1220, -0.036, 0.1, 0.208, 0.26], [1222, 0.085, 0.175, 0.225, 0.305], [1224, 0.108, 0.19, 0.23, 0.32],
  [1226, 0.108, 0.19, 0.23, 0.32], [1228, 0.07, 0.165, 0.225, 0.3], [1230, 0.0, 0.11, 0.215, 0.274], [1232, -0.6, -0.42, 0.16, -0.08], [1233, -0.95, -0.8, 0.12, -0.36],
];
const row = (T: number[][], k: number, j: number) => KF(k, T.map((r) => r[0]), T.map((r) => r[j]));

// bolas do carregamento: quadro, y, largura, altura
const TOP = [[1232, 540, 150, 200], [1233, 447, 184, 240], [1234, 291, 202, 264], [1235, 213, 225, 269], [1236, 172, 239, 266], [1238, 135, 255, 248], [1240, 124, 262, 243], [1244, 133, 250, 252], [1245, 148, 244, 244], [1248, 180, 240, 240], [1251, 245, 236, 238], [1253, 295, 234, 236], [1255, 364, 232, 236], [1256, 408, 228, 232], [1258, 528, 214, 216], [1259, 625, 200, 206], [1260, 728, 190, 196]];
const MID = [[1233, 560, 150, 200], [1234, 505, 172, 220], [1235, 459, 197, 250], [1236, 438, 220, 257], [1238, 433, 246, 248], [1240, 440, 255, 243], [1244, 457, 250, 238], [1245, 464, 244, 242], [1248, 484, 240, 240], [1251, 520, 238, 238], [1253, 550, 236, 236], [1255, 588, 232, 234], [1256, 616, 228, 230], [1258, 690, 212, 214], [1259, 745, 196, 204], [1260, 813, 186, 196]];
const BOT = [[1230, 554, 292, 292], [1232, 572, 288, 298], [1233, 578, 287, 310], [1234, 592, 282, 312], [1235, 610, 278, 307], [1236, 633, 273, 298], [1238, 677, 264, 277], [1240, 709, 255, 259], [1244, 757, 246, 245], [1245, 764, 244, 244], [1248, 776, 240, 240], [1251, 798, 238, 238], [1253, 810, 236, 236], [1255, 828, 232, 232], [1256, 842, 230, 230], [1258, 880, 216, 216], [1259, 905, 206, 206], [1260, 942, 196, 196]];
const INK = "linear-gradient(150deg, #0c0c0c 12%, #1c1c1c 50%, #303030 92%)";

const Ball: React.FC<{ T: number[][]; k: number; rim?: number; tilt?: number }> = ({ T, k, rim = 0, tilt = 0 }) => {
  const [y, w, h] = [1, 2, 3].map((j) => row(T, k, j));
  return (
    <div style={{ position: "absolute", left: 960 - w / 2, top: y - h / 2, width: w, height: h, borderRadius: Math.max(w, h) / 2, background: INK, overflow: "hidden" }}>
      {rim > 0.01 && <div style={{ position: "absolute", inset: 0, opacity: rim, background: `radial-gradient(circle at ${46 - tilt}% 64%, rgba(170,170,170,0) 48%, rgba(175,175,175,0.75) 74%)` }} />}
    </div>
  );
};

/** 0:33 — chat: a pergunta é digitada, o botão vira o carregador de três bolas. */
export const Chat: React.FC = () => {
  const k = useT(CHAT[0]) * 30;
  const [h, bx, yc] = cam(k);
  const n = Math.round(k) < 1095 ? 0 : (CAM.typed[Math.min(CAM.typed.length - 1, Math.round(k) - 1095)] ?? 0);
  const typing = Math.round(k) >= 1095;
  const f = Math.round(k);
  const caret = typing && !(f >= 1112 && f <= 1116) && !(f >= 1175 && f <= 1181) && !(f >= 1189 && f <= 1195) && !(f >= 1202 && f <= 1208);
  const box = Math.min(KF(k, [1010, 1014, 1018, 1022, 1026, 1031], [0, 0.12, 0.35, 0.62, 0.85, 1]), KF(k, [1217, 1220, 1222, 1226], [1, 0.62, 0.3, 0]));
  const title = KF(k, [1019, 1022, 1026, 1030, 1034, 1042], [0, 0.12, 0.34, 0.6, 0.84, 1]);
  const ink = Math.min(KF(k, [1014, 1018, 1026, 1034, 1042], [0, 0.1, 0.5, 0.86, 1]), KF(k, [1193, 1195.5, 1200, 1206], [1, 0.68, 0.7, 1]));
  const hint = KF(k, [1010, 1018, 1030], [0, 0.35, 1]);
  const press = KF(k, [1193, 1196, 1198, 1202], [1, 0.93, 0.95, 1]);
  const d = 0.744 * h * press;
  const A = [1, 2, 3, 4].map((j) => row(ARROW, k, j) * 100);
  // o original suaviza a tela inteira no segundo zoom
  const soft = KF(k, [1125, 1127, 1129, 1131, 1133], [0, 2.6, 2.6, 1, 0]);
  const rim = KF(k, [1233, 1238, 1244, 1249], [0.9, 0.75, 0.4, 0]);
  return (
    <AbsoluteFill style={{ opacity: KF(k, [1008, 1012, 1015, 1016.5], [0, 0.6, 0.92, 1]), fontFamily: INTER }}>
      <Fill color="#fefefe" />
      {k < 1231.5 && (
        <AbsoluteFill style={{ filter: soft > 0.1 ? `blur(${soft}px)` : undefined }}>
          <Img src={staticFile("media/chat_title.png")} style={{ position: "absolute", left: bx - KF(k, [1088, 1090, 1169, 1180], [9.0, 8.994, 8.994, 8.955]) * h, top: yc - 1.783 * h, width: 4.813 * h, height: 0.4813 * h, opacity: title * (1 - 0.08 * soft) }} />
          <div style={{ position: "absolute", boxSizing: "border-box", left: bx - (k < 1090 ? 13.75 : 13.575) * h, top: yc - 0.5 * h - 1, width: (k < 1090 ? 14.25 : 14.075) * h, height: h + 2, borderRadius: h, background: "#fafafc", border: `${Math.max(1.6, 0.0125 * h)}px solid #e5e5ea`, opacity: box }}>
            <div style={{ position: "absolute", left: (k < 1090 ? 0.42 : 0.41) * h, top: -0.028 * h, height: "100%", display: "flex", alignItems: "center", whiteSpace: "pre", fontSize: 0.2917 * h, color: typing ? "#4d4d52" : "#85858c", opacity: hint * (1 - 0.17 * soft), letterSpacing: 0 }}>
              {typing ? TEXT.slice(0, n >= 55 ? TEXT.length : n) : "How can I help you today?"}
              {caret && <div style={{ width: Math.max(1.5, 0.019 * h), height: 0.39 * h, marginLeft: 0.004 * h, background: "#3c3c40" }} />}
            </div>
          </div>
          <div style={{ position: "absolute", left: bx - d / 2, top: yc - d / 2, width: d, height: d, borderRadius: "50%", background: INK, opacity: ink, overflow: "hidden" }} />
        </AbsoluteFill>
      )}
      {k >= 1231.5 && (
        <>
          <Ball T={TOP} k={k} rim={rim * 0.45} tilt={-6} />
          {k >= 1232.8 && <Ball T={MID} k={k} rim={rim} tilt={KF(k, [1236, 1246], [0, 22])} />}
          <Ball T={BOT} k={k} />
        </>
      )}
      {k > 1014 && k < 1234 && (
        <div style={{ position: "absolute", left: (k < 1231.5 ? bx : 960) - d / 2, top: (k < 1231.5 ? yc : row(BOT, k, 1)) - d / 2, width: d, height: d, borderRadius: "50%", overflow: "hidden", opacity: k < 1040 ? ink : 1, filter: k > 1231 ? "blur(2px)" : undefined }}>
          <svg viewBox="-50 -50 100 100" width={d} height={d}>
            <path d={`M0 ${A[0]}V${A[3]}M${-A[2]} ${A[1]}L0 ${A[0]}L${A[2]} ${A[1]}`} fill="none" stroke="#fff" strokeWidth={5.2} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      )}
      {k > 1165 && k < 1218 && (
        <div style={{ position: "absolute", left: row(CUR, k, 1), top: row(CUR, k, 2), transformOrigin: "0 0", transform: `rotate(${row(CUR, k, 3)}deg) scale(${row(CUR, k, 4) * 0.86}, ${row(CUR, k, 4)})` }}>
          <Cursor size={216} style={{ left: -27, top: -18, filter: "drop-shadow(0 6px 8px rgba(0,0,0,0.28))" }} />
        </div>
      )}
    </AbsoluteFill>
  );
};

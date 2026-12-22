import React from "react";
import { AbsoluteFill, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { Track, Tracked } from "../components/Tracked";
import WIN from "../track/ideasA.json";
import TABLE from "../track/ideasB.json";
import { kf } from "../util";
import { useT } from "./common";

export const IDEAS: [number, number] = [42.03, 47.8];
const LIN = (n: number) => n;
const W = 2460;
const H = 1480;
const plate = (n: string) => ({ backgroundImage: `url(${staticFile(`media/plates/${n}.jpg`)})`, backgroundSize: `${W}px ${H}px` });

// cards da tabela inclinada (quadriláteros em coordenadas da placa) e quadro em que cada um pousa
const CARDS: { p: [number, number][]; in: number; fly: boolean }[] = [
  { p: [[636, 360], [957, 406], [830, 734], [525, 669]], in: 1290, fly: false },
  { p: [[970, 415], [1338, 463], [1229, 809], [849, 734]], in: 1297, fly: false },
  { p: [[1351, 462], [1781, 513], [1679, 891], [1240, 811]], in: 1311, fly: true },
  { p: [[1807, 516], [2250, 571], [2250, 1002], [1704, 891]], in: 1326, fly: true },
  { p: [[466, 720], [809, 760], [665, 1118], [334, 1035]], in: 1345, fly: true },
];

/** 0:42 — o app de ideias sobe estreito, se desdobra, a câmera mergulha e os conceitos caem na mesa. */
export const Ideas: React.FC = () => {
  const t = useT(IDEAS[0]);
  const k = t * 30;
  const cut = 1302.5;
  const edge = kf(k, [1261, 1263, 1267, 1270, 1272, 1274, 1276, 1278, 1280, 1281, 1282, 1284, 1286, 1290, 1294], [831, 824, 829, 836, 848, 876, 922, 1006, 1208, 1646, 1692, 1800, 1905, 1945, 1954], LIN);
  const side = kf(k, [1261, 1264, 1268, 1272, 1277, 1281], [345, 385, 500, 600, 700, 1300], LIN);
  const folders = kf(k, [1263, 1267, 1271, 1275, 1281], [270, 330, 400, 455, 620], LIN);
  const head = kf(k, [1281, 1286, 1291], [270, 400, 620], LIN);
  const wipe = (y: number, soft: number) => `linear-gradient(180deg, transparent ${y - soft}px, #000 ${y}px)`;
  const blur = kf(k, [1299, 1300, 1302, 1302.5, 1304, 1306, 1308, 1312], [0, 2, 7, 11, 9, 5, 2.5, 0], LIN);
  if (k < cut) {
    return (
      <AbsoluteFill>
        <Fill color="#fdfdfd" />
        <div style={{ position: "absolute", inset: 0, filter: blur > 0.2 ? `blur(${blur}px)` : undefined }}>
          <Tracked track={WIN as Track} t={t} style={{ opacity: kf(k, [1260, 1264], [0.85, 1], LIN) }}>
            <div style={{ position: "absolute", left: 0, top: 0, width: edge - 24, height: H, ...plate("ideasA") }} />
            <div style={{ position: "absolute", left: edge - 24, top: 0, width: 160, height: H, ...plate("ideasA"), backgroundPosition: `${-(1954 - 24)}px 0` }} />
            {side < 1290 && <div style={{ position: "absolute", left: 508, top: 340, width: 62, height: 840, background: "#fafafc", WebkitMaskImage: wipe(side - 340, 70), maskImage: wipe(side - 340, 70) }} />}
            {folders < 610 && <div style={{ position: "absolute", left: 584, top: 304, width: 235, height: 240, background: "#f9fafd", WebkitMaskImage: wipe(folders - 304, 50), maskImage: wipe(folders - 304, 50) }} />}
            {head < 610 && <div style={{ position: "absolute", left: 836, top: 306, width: Math.max(0, Math.min(1112, edge - 842)), height: 320, background: "#fdfdfd", WebkitMaskImage: wipe(head - 306, 110), maskImage: wipe(head - 306, 110) }} />}
            {k > 1289 && (
              <div style={{ position: "absolute", left: 800, top: 500, width: 620, height: 280, overflow: "hidden", clipPath: "inset(18px 0 0 38px)" }}>
                <div style={{ position: "absolute", inset: 0, backgroundImage: `url(${staticFile("media/plates/ideasC.jpg")})`, opacity: kf(k, [1289, 1299], [0, 1], LIN) }} />
              </div>
            )}
          </Tracked>
          {k < 1264 && (
            <div style={{ position: "absolute", left: kf(k, [1261, 1263], [897, 906], LIN), top: kf(k, [1261, 1262, 1263], [832, 860, 868], LIN), width: kf(k, [1261, 1263], [126, 104], LIN), height: 400, borderRadius: 60, background: "#111", opacity: kf(k, [1261, 1262, 1263, 1264], [0.14, 0.1, 0.06, 0], LIN) }} />
          )}
        </div>
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill>
      <Fill color="#fdfdfd" />
      <div style={{ position: "absolute", inset: -40, filter: blur > 0.2 ? `blur(${blur}px)` : undefined }}>
        <div style={{ position: "absolute", left: 40, top: 40 }}>
          <Tracked track={TABLE as Track} t={t}>
            <div style={{ position: "absolute", inset: 0, ...plate("ideasB0") }} />
            {CARDS.map((c, i) => {
              if (k < c.in) return null;
              const o = kf(k, [c.in, c.in + (c.fly ? 14 : 9)], [0, 1], LIN);
              // levantado enquanto aparece, pousa depois (sombra encolhe)
              const l = c.fly ? kf(k, [c.in, c.in + 14, c.in + 24, c.in + 30], [1.25, 1, 0.3, 0], LIN) : 0;
              const poly = `polygon(${c.p.map(([x, y]) => `${x}px ${y}px`).join(",")})`;
              return (
                <div key={i} style={{ position: "absolute", inset: 0, opacity: o, transform: `translate(${-10 * l}px, ${-2 * l}px) scale(${1 + 0.05 * l})`, transformOrigin: `${c.p[0][0]}px ${c.p[0][1]}px`, filter: l > 0.02 ? `drop-shadow(0 ${14 * l}px ${12 * l}px rgba(40,40,60,${0.3 * l}))` : undefined }}>
                  <div style={{ position: "absolute", inset: 0, ...plate("ideasB"), clipPath: poly }} />
                </div>
              );
            })}
          </Tracked>
        </div>
      </div>
    </AbsoluteFill>
  );
};

import React from "react";
import { AbsoluteFill } from "remotion";
import { Fill } from "../components/Background";
import { MascotBust } from "../components/Mascot";
import { PhoneCard } from "../components/Media";
import { ScriptDoc } from "../components/AppUI";
import { C } from "../theme";
import { easeOut, kf, easeInOut, rng, pop } from "../util";
import { useT } from "./common";

export const MASCOT_IN: [number, number] = [16.4, 17.3];
export const PILL: [number, number] = [17.3, 21.5];
export const DOCS: [number, number] = [21.5, 26.7];

/** 0:16 — o mascote em busto "pula" na tela (no original, por cima do apresentador). */
export const MascotIn: React.FC = () => {
  const t = useT(MASCOT_IN[0]);
  const s = 0.4 + 0.6 * pop(t, 16.4, 0.45, 0.4);
  const y = kf(t, [16.4, 16.62, 17.3], [260, 0, -8], easeOut);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 60% 40%, #e9e3d6 0%, #c9c0ad 60%, #8f8b74 100%)", filter: "blur(30px)" }} />
      {/* posição medida no original: busto de x 860 a 1394, topo em y 63 */}
      <AbsoluteFill style={{ transform: `translateY(${y}px) scale(${s})`, transformOrigin: "1110px 1080px" }}>
        {/* camiseta escura por trás do pescoço (no original é a roupa do apresentador) */}
        <div
          style={{
            position: "absolute",
            left: 1110 - 560,
            top: 770,
            width: 1120,
            height: 520,
            borderRadius: "48% 48% 0 0 / 60% 60% 0 0",
            background: "linear-gradient(180deg, #34343a 0%, #232327 100%)",
            filter: "blur(1.5px)",
          }}
        />
        <MascotBust height={756} style={{ position: "absolute", left: 860, top: 63 }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** Pílula 3D "scentless": discos empilhados em Z dão a espessura. */
const Pill: React.FC<{ w: number; h: number; ry: number; rx: number; rz: number }> = ({ w, h, ry, rx, rz }) => {
  const layers = 14;
  return (
    <div style={{ width: w, height: h, transformStyle: "preserve-3d", transform: `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)` }}>
      {Array.from({ length: layers }).map((_, i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "50%",
            background: i === layers - 1 ? "radial-gradient(circle at 40% 35%, #9f93e6, #7c6ed0 70%)" : "#6556b8",
            transform: `translateZ(${(i - layers / 2) * 3.2}px)`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {(i === layers - 1 || i === 0) && (
            <span style={{ fontFamily: "Georgia, serif", fontSize: w * 0.17, color: "#1b1340", letterSpacing: "-0.02em", transform: `rotate(-12deg) ${i === 0 ? "scaleX(-1)" : ""}` }}>
              ·scentless
            </span>
          )}
        </div>
      ))}
    </div>
  );
};

const CLUSTER: { x: number; y: number; w: number; r: number; label?: string }[] = [
  { x: 204, y: 500, w: 280, r: -8, label: "Tallow and Honey Balm." },
  { x: 636, y: 230, w: 240, r: 2, label: "Guess where" },
  { x: 480, y: 640, w: 255, r: 1 },
  { x: 770, y: 600, w: 240, r: -1, label: "I just mas" },
  { x: 900, y: 400, w: 240, r: 4 },
  { x: 1070, y: 560, w: 255, r: 3, label: "pilates board" },
  { x: 860, y: 780, w: 245, r: -2, label: "LIFE" },
  { x: 1280, y: 300, w: 240, r: 4, label: "4-day trip to LA" },
  { x: 1300, y: 690, w: 270, r: 6, label: "feels like" },
  { x: 1590, y: 530, w: 250, r: 3, label: "Drink your skincare?!" },
];

/** 0:17 — pílula gira, vira um card com brilho e se abre num leque de anúncios. */
export const Pill_: React.FC = () => {
  const t = useT(PILL[0]);
  const pillVis = kf(t, [18.85, 19.0], [1, 0]);
  const px = kf(t, [17.3, 17.9, 18.5], [880, 870, 900], easeInOut);
  const py = kf(t, [17.3, 17.9, 18.5], [560, 440, 470], easeInOut);
  const pScale = kf(t, [17.3, 17.6, 18.0, 18.8], [0.6, 1, 1.05, 0.7], easeOut);
  const ry = kf(t, [17.3, 18.9], [-60, 210], easeInOut);
  const rx = kf(t, [17.3, 18.0, 18.9], [20, 50, 30]);
  const rz = kf(t, [17.3, 18.9], [-10, 15]);

  const glow = kf(t, [18.85, 19.1, 19.9, 20.4], [0, 1, 0.8, 0], easeInOut);
  const spread = (i: number) => kf(t, [19.25 + (i % 5) * 0.12, 19.9 + (i % 5) * 0.12], [0, 1], easeOut);
  const r = rng(4);
  return (
    <AbsoluteFill>
      <Fill color={C.beige} />
      <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 50%, rgba(250,236,140,${glow}) 0%, rgba(250,236,140,${glow * 0.4}) 22%, rgba(250,236,140,0) 45%)` }} />
      {pillVis > 0 && (
        <div style={{ position: "absolute", left: px - 190, top: py - 190, perspective: 1200, opacity: pillVis, transform: `scale(${pScale})` }}>
          <Pill w={380} h={380} ry={ry} rx={rx} rz={rz} />
        </div>
      )}
      {t >= 18.85 &&
        CLUSTER.map((c, i) => {
          const p = i === 4 ? Math.max(spread(i), kf(t, [18.85, 19.1], [0, 1], easeOut)) : spread(i);
          const x = 960 + (c.x - 960) * p;
          const y = 540 + (c.y - 540) * p;
          const w = c.w * (0.95 + 0.05 * p);
          const breathe = Math.sin(t * 2 + r() * 6) * 4 * p;
          const rotY = (1 - p) * 70;
          return (
            <div key={i} style={{ position: "absolute", left: x - w / 2, top: y - (w * 1.75) / 2 + breathe, perspective: 1000, opacity: kf(p, [0, 0.15], [0, 1]) }}>
              <div style={{ transform: `rotateY(${rotY}deg) rotate(${c.r * p}deg)` }}>
                <PhoneCard w={w} seed={30 + i} label={c.label} tint={0.75 - 0.25 * p} style={{ position: "relative" }} />
              </div>
            </div>
          );
        })}
    </AbsoluteFill>
  );
};
export { Pill_ as PillScene };

/** 0:21 — roteiro UGC, troca de página, parede de documentos, e um único anúncio viral. */
export const Docs: React.FC = () => {
  const t = useT(DOCS[0]);
  // fase 1: um documento
  const docIn = kf(t, [21.5, 21.9], [0, 1], easeOut);
  const docRotX = kf(t, [21.5, 21.9, 22.3], [30, 0, 0], easeOut);
  const docRotZ = kf(t, [21.9, 22.3], [0, 4], easeInOut);
  const flip = kf(t, [22.2, 22.6], [0, 1], easeInOut);
  const shrink = kf(t, [23.0, 23.9], [1, 0.38], easeInOut);
  const wall = kf(t, [23.7, 24.3], [0, 1], easeOut);
  const wallZoom = kf(t, [23.8, 25.2], [1.8, 1.0], easeOut);
  const phone = kf(t, [24.8, 25.5], [0, 1], easeOut);
  const wallOut = kf(t, [25.2, 25.6], [1, 0], easeInOut);

  const cols = 13;
  const rows = 5;
  return (
    <AbsoluteFill>
      <Fill color={C.beige} />
      {wall > 0 && (
        <AbsoluteFill style={{ opacity: wall * wallOut, transform: `scale(${wallZoom})`, filter: `blur(${(1 - wallOut) * 6}px)` }}>
          {Array.from({ length: rows * cols }).map((_, i) => {
            const c = i % cols;
            const row = Math.floor(i / cols);
            const appear = kf(t, [23.7 + ((c * 7 + row * 3) % 10) * 0.04, 24.1 + ((c * 7 + row * 3) % 10) * 0.04], [0, 1], easeOut);
            return (
              <ScriptDoc
                key={i}
                w={126}
                variant={(c + row) % 3}
                style={{ left: -40 + c * 155, top: -40 + row * 240 + (c % 2) * 20, opacity: appear, transform: `translateY(${(1 - appear) * 30}px)` }}
              />
            );
          })}
        </AbsoluteFill>
      )}
      {shrink > 0.39 && (
        <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", perspective: 1600, opacity: docIn * kf(t, [23.8, 24.0], [1, 0]) }}>
          <div style={{ position: "relative", width: 500, height: 650, transform: `scale(${shrink}) rotateX(${docRotX}deg) rotateZ(${docRotZ * (1 - flip)}deg) translateY(${(1 - docIn) * 80}px)`, transformStyle: "preserve-3d" }}>
            <div style={{ position: "absolute", inset: 0, transformOrigin: "0% 50%", transform: `rotateY(${-flip * 160}deg)`, backfaceVisibility: "hidden", zIndex: 2 }}>
              <ScriptDoc w={500} variant={0} />
            </div>
            <ScriptDoc w={500} variant={1} />
          </div>
        </AbsoluteFill>
      )}
      {phone > 0 && (
        <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
          <div style={{ position: "relative", width: 340, height: 600, transform: `translateY(${Math.sin(t * 1.5) * 6}px) scale(${0.3 + 0.7 * pop(t, 24.8, 0.75, 0.35)}) rotate(${2 - 2 * phone + 1.5}deg)`, opacity: kf(phone, [0, 0.2], [0, 1]) }}>
            <PhoneCard w={340} h={600} seed={77} src="media/ugc10.jpg" label="Going to see a West End show ✨Alone✨" labelColor="#fff" radius={22} style={{ border: "6px solid #2b2b2b" }} />
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

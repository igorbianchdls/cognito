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
  // tempos e poses medidos quadro a quadro no original
  const pillVis = kf(t, [18.86, 18.98], [1, 0]);
  const PK = [17.3, 17.75, 18.11, 18.47, 18.86];
  const px = kf(t, PK, [700, 945, 965, 1010, 960], easeOut);
  const py = kf(t, PK, [1260, 560, 455, 430, 470], easeOut);
  const pScale = kf(t, PK, [0.55, 1.0, 1.42, 1.18, 0.72], easeInOut);
  const ry = kf(t, PK, [70, 38, 8, 0, 0], easeInOut);
  const rx = kf(t, PK, [-20, 0, 36, 74, 84], easeInOut);
  const rz = kf(t, PK, [30, 4, -22, -18, -3], easeInOut);

  const glow = kf(t, [18.75, 19.05, 19.9, 20.6], [0, 1, 0.85, 0], easeInOut);
  // um card surge no lugar da pílula, gira, e o leque se abre devagar até 21,5 s
  const spread = (i: number) => kf(t, [19.65 + (i % 5) * 0.12, 20.85 + (i % 5) * 0.12], [0, 1], easeInOut);
  const clusterScale = kf(t, [19.6, 20.8, 21.5], [0.62, 0.86, 1.0], easeInOut);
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
          const first = i === 4;
          const p = spread(i);
          const appear = first ? kf(t, [18.88, 19.1], [0, 1], easeOut) : p;
          const x = 960 + (c.x - 960) * p * clusterScale;
          const y = 540 + (c.y - 540) * p * clusterScale;
          const w = c.w * (0.95 + 0.05 * p) * (0.75 + 0.25 * clusterScale) * (first ? 0.9 + 0.1 * appear : 1);
          const breathe = Math.sin(t * 2 + r() * 6) * 4 * p;
          // o primeiro card chega de costas (lilás) e gira mostrando o vídeo
          const rotY = first ? kf(t, [18.88, 19.6, 20.2], [-40, 30, 0], easeInOut) * (1 - p) + 0 : (1 - p) * 70;
          return (
            <div key={i} style={{ position: "absolute", left: x - w / 2, top: y - (w * 1.75) / 2 + breathe, perspective: 1000, opacity: kf(appear, [0, 0.15], [0, 1]) }}>
              <div style={{ transform: `rotateY(${rotY}deg) rotate(${c.r * p}deg)` }}>
                <PhoneCard w={w} seed={30 + i} label={c.label} tint={first ? kf(t, [18.9, 19.5, 20.3], [1, 0.95, 0.5]) : 0.75 - 0.25 * p} style={{ position: "relative" }} />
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
  // fase 1: um documento (tempos, escala e posição medidos no original)
  const docIn = kf(t, [21.5, 21.78], [0, 1], easeOut);
  const DK = [21.78, 22.3, 22.96, 23.2, 23.59, 23.97];
  const docScale = kf(t, DK, [1.36, 1.22, 1.28, 1.26, 0.96, 0.46], easeInOut);
  const docY = kf(t, DK, [-36, 0, -6, -4, -90, -270], easeInOut);
  const docRotZ = kf(t, [21.78, 22.3, 22.4, 22.9], [0, -8, -8, 0], easeInOut);
  const flip = kf(t, [22.38, 22.86], [0, 1], easeInOut);
  const docOut = kf(t, [23.9, 24.15], [1, 0]);
  const wall = kf(t, [23.75, 24.2], [0, 1], easeOut);
  const wallZoom = kf(t, [23.8, 25.15], [1.6, 1.0], easeOut);
  const wallPan = kf(t, [23.8, 25.3], [60, -40]);
  const wallOut = kf(t, [25.15, 25.5], [1, 0], easeInOut);
  // o celular nasce pequeno no meio da parede e cresce até ~360 px de largura
  const phone = kf(t, [25.05, 25.15], [0, 1]);
  const phoneScale = kf(t, [25.05, 25.5, 25.9, 26.7], [0.12, 0.88, 1.04, 1.08], easeOut);

  const cols = 13;
  const rows = 5;
  // a grade tem 13 colunas de 178 px
  return (
    <AbsoluteFill>
      <Fill color={C.beige} />
      {wall > 0 && (
        <AbsoluteFill style={{ opacity: wall * wallOut, transform: `translateX(${wallPan}px) scale(${wallZoom})`, filter: `blur(${(1 - wallOut) * 6}px)` }}>
          {Array.from({ length: rows * cols }).map((_, i) => {
            const c = i % cols;
            const row = Math.floor(i / cols);
            const appear = kf(t, [23.7 + ((c * 7 + row * 3) % 10) * 0.04, 24.1 + ((c * 7 + row * 3) % 10) * 0.04], [0, 1], easeOut);
            return (
              <ScriptDoc
                key={i}
                w={150}
                variant={(c + row) % 3}
                style={{ left: -60 + c * 178, top: -60 + row * 262 + (c % 2) * 24, opacity: appear, transform: `translateY(${(1 - appear) * 30}px)` }}
              />
            );
          })}
        </AbsoluteFill>
      )}
      {docOut > 0 && (
        <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", perspective: 1600, opacity: docOut }}>
          <div
            style={{
              position: "relative",
              width: 500,
              height: 650,
              // entra varrendo da direita, girado, como uma folha jogada na mesa
              transform: `translate(${(1 - docIn) * 1100}px, ${docY + (1 - docIn) * -260}px) scale(${docScale}) rotateZ(${docRotZ + (1 - docIn) * 28}deg)`,
              transformStyle: "preserve-3d",
            }}
          >
            <div style={{ position: "absolute", inset: 0, transformOrigin: "0% 50%", transform: `rotateY(${-flip * 160}deg)`, backfaceVisibility: "hidden", zIndex: 2 }}>
              <ScriptDoc w={500} variant={0} />
            </div>
            <ScriptDoc w={500} variant={1} />
          </div>
        </AbsoluteFill>
      )}
      {phone > 0 && (
        <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
          <div style={{ position: "relative", width: 340, height: 600, transform: `translateY(${Math.sin(t * 1.5) * 6 + (1 - phone) * 60}px) scale(${phoneScale}) rotate(${kf(t, [25.05, 25.9], [-3, 1.5], easeOut)}deg)`, opacity: phone }}>
            <PhoneCard w={340} h={600} seed={77} src="media/ugc10.jpg" label="Going to see a West End show ✨Alone✨" labelColor="#fff" radius={22} style={{ border: "6px solid #2b2b2b" }} />
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

import React from "react";
import { AbsoluteFill } from "remotion";
import { Checker } from "../components/Background";
import { GlassBubble } from "../components/Glass";
import { AppIcon } from "../components/Mascot";
import { INTER, SERIF } from "../theme";
import { easeOut, kf, easeInOut } from "../util";
import { useT } from "./common";

export const LOGOS: [number, number] = [7.9, 15.8];

const L: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <span style={{ fontFamily: INTER, fontWeight: 700, letterSpacing: "-0.02em", ...style }}>{children}</span>
);

const Gruns = () => <L style={{ fontWeight: 800, fontSize: "1.25em", fontStyle: "italic" }}>grüns</L>;
const Lume = () => (
  <div style={{ background: "#fff", color: "#7E71C0", fontFamily: SERIF, fontSize: "1.05em", padding: "0.12em 0.35em", borderRadius: "40%" }}>Lumē</div>
);
const Legends = () => (
  <div style={{ background: "#fff", color: "#6a5cb4", fontFamily: INTER, fontWeight: 800, fontSize: "0.62em", letterSpacing: "0.08em", padding: "0.2em 0.5em", transform: "skewX(-10deg)" }}>
    LEGENDS
  </div>
);

// Anel de bolhas (posições medidas no original, em px de 1920x1080).
const RING: [number, number, React.ReactNode][] = [
  [366, 186, <L style={{ fontSize: "0.5em" }}>Dedoles</L>],
  [660, 186, <Gruns />],
  [1260, 183, <L style={{ fontSize: "0.4em", letterSpacing: "0.2em" }}>MARS MEN</L>],
  [1560, 186, <L style={{ fontSize: "0.55em", fontWeight: 400 }}>synchro</L>],
  [216, 360, <L style={{ fontSize: "0.45em", fontWeight: 500 }}>Bauheimat</L>],
  [513, 360, <span style={{ fontFamily: SERIF, fontSize: "0.5em" }}>PARLOR</span>],
  [1404, 360, <L style={{ fontSize: "0.7em", fontWeight: 900 }}>GAINS</L>],
  [1701, 360, null],
  [66, 537, <L style={{ fontSize: "0.4em" }}>ANACONDA</L>],
  [366, 537, <L style={{ fontSize: "0.55em", fontWeight: 900 }}>scrtch</L>],
  [1560, 537, <span style={{ fontFamily: SERIF, fontSize: "0.4em" }}>Sofia & Spritz</span>],
  [1854, 537, <L style={{ fontSize: "0.6em", letterSpacing: "0.1em" }}>MANDO</L>],
  [216, 714, <L style={{ fontSize: "0.5em", fontWeight: 900 }}>HELPER</L>],
  [513, 714, <L style={{ fontSize: "0.6em" }}>Mando</L>],
  [1404, 714, <span style={{ fontFamily: SERIF, fontSize: "0.5em", fontStyle: "italic" }}>Dolce</span>],
  [1701, 714, <L style={{ fontSize: "0.55em", fontWeight: 300, letterSpacing: "0.15em" }}>STXNO</L>],
  [660, 891, <L style={{ fontSize: "0.4em", fontWeight: 500 }}>Audien Hearing</L>],
  [1260, 891, <Legends />],
  [1560, 891, <span style={{ fontFamily: SERIF, fontSize: "0.75em" }}>saalt</span>],
  [810, 9, null],
  [1110, 9, <Lume />],
  [810, 1068, <L style={{ fontSize: "0.45em" }}>LightLift</L>],
  [1110, 1068, <L style={{ fontSize: "0.45em" }}>Elevate</L>],
  [1960, 186, null],
  [-40, 360, null],
];

const FINAL = [
  { from: 1, x: 414, node: <Gruns /> },
  { from: 20, x: 960, node: <Lume /> },
  { from: 17, x: 1504, node: <Legends /> },
];

/** 0:08 — ícone do app dá zoom-out, aparecem as bolhas de clientes; 3 ficam em destaque. */
export const Logos: React.FC = () => {
  const t = useT(LOGOS[0]);

  // Ícone: entra gigante e girado, assenta no centro.
  // escala e posição medidas no original (o ícone recua devagar até ~9,2 s)
  const IK = [7.9, 8.2, 8.45, 8.7, 8.95, 9.3];
  const iconScale = kf(t, IK, [4.6, 3.0, 2.1, 1.5, 1.1, 1.0], easeOut);
  const iconRotZ = kf(t, IK, [-16, -10, -7, -4, -1, 0], easeOut);
  const iconRotY = kf(t, IK, [-38, -28, -20, -12, -4, 0], easeOut);
  const iconX = kf(t, IK, [420, 180, 60, 20, 4, 0], easeOut);
  const iconOut = kf(t, [11.4, 11.72], [1, 0], easeInOut);

  const ringIn = (i: number) => kf(t, [8.82 + (i % 7) * 0.05, 9.45 + (i % 7) * 0.05], [0, 1], easeOut);
  const ringOut = kf(t, [11.4, 11.7], [1, 0], easeInOut);
  const settle = kf(t, [11.48, 12.6], [0, 1], easeOut);
  const zoom = kf(t, [9.0, 11.2], [1.04, 1.0]) * kf(t, [12.0, 15.8], [1, 1.05]);

  return (
    <AbsoluteFill>
      <Checker />
      <AbsoluteFill style={{ transform: `scale(${zoom})` }}>
        {RING.map(([x, y, node], i) => {
          const finalIdx = FINAL.findIndex((f) => f.from === i);
          if (finalIdx >= 0) return null;
          const a = ringIn(i) * ringOut;
          const blur = (1 - ringIn(i)) * 10 + (1 - ringOut) * 8;
          const s = 0.6 + 0.4 * ringIn(i);
          return (
            <GlassBubble key={i} size={150} style={{ left: x, top: y, opacity: a, filter: `blur(${blur}px)`, transform: `scale(${s})` }}>
              {node}
            </GlassBubble>
          );
        })}
        {FINAL.map((fb, k) => {
          const [rx, ry] = RING[fb.from];
          const x = rx + (fb.x - rx) * settle;
          const y = ry + (536 - ry) * settle;
          const size = 150 + (330 - 150) * settle;
          const a = ringIn(fb.from);
          return (
            <GlassBubble key={k} size={size} style={{ left: x, top: y, opacity: a, filter: `blur(${(1 - a) * 10}px)` }}>
              {fb.node}
            </GlassBubble>
          );
        })}
      </AbsoluteFill>
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", perspective: 1400, opacity: iconOut }}>
        <div
          style={{
            transform: `translateX(${iconX}px) scale(${iconScale * (0.85 + 0.15 * iconOut)}) rotateY(${iconRotY}deg) rotateZ(${iconRotZ}deg)`,
            filter: `blur(${kf(t, [7.9, 8.3], [6, 0])}px)`,
          }}
        >
          <AppIcon size={500} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

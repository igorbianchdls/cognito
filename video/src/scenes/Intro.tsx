import React from "react";
import { AbsoluteFill } from "remotion";
import { Checker } from "../components/Background";
import { MascotHead } from "../components/Mascot";
import { Wordmark } from "../components/Wordmark";
import { kf, easeOut } from "../util";
import { useT } from "./common";

export const INTRO: [number, number] = [2.0, 3.5333];

/** 0:02 — "Parker" no fundo roxo; o mascote sai de trás do letreiro para o canto. */
export const Intro: React.FC = () => {
  const t = useT(INTRO[0]);
  // trajetória medida quadro a quadro no original: sai de trás do "r", sobe para o
  // canto e no fim atravessa rápido para a esquerda
  const T = [2.0, 2.07, 2.14, 2.21, 2.28, 2.35, 2.6, 2.9, 3.2, 3.264, 3.328, 3.392, 3.456, 3.53];
  const x = kf(t, T, [1330, 1410, 1470, 1560, 1590, 1650, 1680, 1700, 1660, 1590, 1470, 1182, 660, 520]);
  const y = kf(t, T, [560, 522, 492, 432, 420, 372, 300, 270, 210, 180, 150, 150, 210, 210]);
  const size = kf(t, T, [150, 210, 240, 260, 270, 300, 330, 340, 340, 340, 340, 340, 340, 340]);
  const rot = kf(t, T, [0, -10, -8, 0, 6, 14, 6, 0, -4, -8, -12, -14, -8, -4]);
  const wmScale = kf(t, [2.0, 3.53], [0.97, 1.06]);
  const wmX = kf(t, [2.0, 2.4], [-20, 0], easeOut);
  return (
    <AbsoluteFill>
      <Checker />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <Wordmark
          text="Parker"
          size={260}
          style={{ transform: `translate(${wmX}px, 0) scale(${wmScale})`, marginTop: -6 }}
          letterStyle={(i) => {
            const d = kf(t, [2.0 + i * 0.03, 2.35 + i * 0.03], [1, 0], easeOut);
            return { transform: `translateY(${-d * 18 * (i % 2 ? 1 : -1)}px) rotate(${d * (i % 2 ? 6 : -6)}deg)` };
          }}
        />
      </AbsoluteFill>
      <div style={{ position: "absolute", left: x - size / 2, top: y - size / 2, transform: `rotate(${rot}deg)` }}>
        <MascotHead size={size} />
      </div>
    </AbsoluteFill>
  );
};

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
  const x = kf(t, [2.0, 2.45, 3.0, 3.53], [1560, 1700, 1650, 1640], easeOut);
  const y = kf(t, [2.0, 2.45, 3.0, 3.53], [470, 290, 270, 265], easeOut);
  const size = kf(t, [2.0, 2.45, 3.0], [170, 270, 280], easeOut);
  const rot = kf(t, [2.0, 2.45, 3.0, 3.53], [18, -8, -2, 0], easeOut);
  const wmScale = kf(t, [2.0, 3.53], [0.97, 1.02]);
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

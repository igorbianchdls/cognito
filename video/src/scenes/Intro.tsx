import React from "react";
import { AbsoluteFill, Easing } from "remotion";
import { Checker } from "../components/Background";
import { cameraAt } from "../components/CameraTrack";
import { MascotTracked } from "../components/MascotTrack";
import { Wordmark } from "../components/Wordmark";
import { kf } from "../util";
import { useT } from "./common";

export const INTRO: [number, number] = [2.0, 3.5333];

const KF = (k: number, ks: number[], vs: number[]) => kf(k, ks, vs, Easing.linear);
/** Salto de cada letra: [quadros, deslocamento vertical (px), rotação (graus)], medido no original. */
const LETTERS: [number[], number[], number[]][] = [
  [[60, 64, 68], [14, 2, 0], [0, 0, 0]],
  [[60, 64, 68], [4, 2, 0], [0, 0, 0]],
  [[60, 62, 66, 70, 76], [10, 14, 12, 4, 0], [-4, 0, 3, 1, 0]],
  [[59, 60, 61, 63, 66, 68, 71, 76], [-60, -4, 14, 24, 20, 8, 1, 0], [-14, -6, 0, 6, 6, 4, 1, 0]],
  [[59, 60, 61, 62, 63, 65, 68, 71, 74, 78], [-150, -100, -48, -18, 4, 18, 18, 7, 1, 0], [-20, -16, -10, -4, 2, 7, 7, 4, 1, 0]],
  [[59, 60, 61, 62, 63, 65, 68, 70, 72, 74, 77, 82], [-190, -128, -78, -28, 4, 32, 42, 32, 16, 6, 0, 0], [-14, -12, -10, -6, 0, 5, 7, 6, 3, 1, 0, 0]],
];

/** 0:02 — "Parker" no fundo roxo; o mascote sai de trás do letreiro e atravessa a tela. */
export const Intro: React.FC = () => {
  const t = useT(INTRO[0]);
  const k = t * 30;
  const cam = cameraAt("intro", t);
  const scale = KF(k, [60, 70, 86, 88, 91, 94, 98, 105], [0.93, 0.972, 0.976, 0.984, 1.018, 1.042, 1.056, 1.072]);
  const letter = (i: number): React.CSSProperties => {
    const [f, y, r] = LETTERS[i];
    return { transform: `translateY(${KF(k, f, y)}px) rotate(${KF(k, f, r)}deg)` };
  };
  const word = (style?: React.CSSProperties) => (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", ...style }}>
      <Wordmark text="Parker" size={260} style={{ transform: `scale(${scale * 1.035})`, marginTop: -6 }} letterStyle={letter} />
    </AbsoluteFill>
  );
  // faixa de brilho que varre o letreiro (P em 94, a em 98, k em 102, e em 105)
  const sx = KF(k, [89, 94, 98, 102, 105, 110], [420, 640, 860, 1060, 1200, 1430]);
  const m = `linear-gradient(105deg, transparent ${((sx - 150) / 1920) * 100}%, #000 ${((sx - 55) / 1920) * 100}%, #000 ${((sx + 45) / 1920) * 100}%, transparent ${((sx + 120) / 1920) * 100}%)`;
  return (
    <AbsoluteFill>
      <Checker a="rgb(118,105,180)" b="rgb(126,113,192)" cell={cam.cell} x={cam.x} y={cam.y} />
      {k < 65 && <MascotTracked t={Math.max(t, 63 / 30)} shadow={false} style={k < 63 ? { marginLeft: -40 * (63 - k), marginTop: 24 * (63 - k), opacity: k < 61.5 ? 0 : 1 } : undefined} />}
      {word()}
      {k > 89 && word({ filter: "brightness(1.22) hue-rotate(4deg)", maskImage: m, WebkitMaskImage: m })}
      {k >= 65 && <MascotTracked t={t} shadow={false} />}
    </AbsoluteFill>
  );
};

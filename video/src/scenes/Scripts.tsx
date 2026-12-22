import React from "react";
import { AbsoluteFill, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { kf } from "../util";
import { Track, Tracked } from "../components/Tracked";
import SIDE from "../track/scrS.json";
import TEXT from "../track/scrT.json";
import WIN from "../track/scrW.json";
import { useT } from "./common";

export const SCRIPTS: [number, number] = [73.36, 78.3];

const LIN = (n: number) => n;
const img = (n: string, w: number, h: number): React.CSSProperties => ({ position: "absolute", left: 0, top: 0, width: w, height: h, backgroundImage: `url(${staticFile(`media/plates/${n}.jpg`)})`, backgroundSize: `${w}px ${h}px` });
const front = (a: number, b: number) => {
  const m = `linear-gradient(180deg, #000 ${a}px, transparent ${b}px)`;
  return { WebkitMaskImage: m, maskImage: m };
};

/** 1:13 — o botão roxo vira fundo, a janela do chat se aproxima e os roteiros são escritos enquanto a página rola. */
export const Scripts: React.FC = () => {
  const t = useT(SCRIPTS[0]);
  const k = t * 30;
  const blur = kf(k, [2230, 2232, 2232.5, 2234, 2236, 2239], [0, 2, 6, 3.5, 1.6, 0], LIN);
  const wrap: React.CSSProperties = { position: "absolute", inset: 0, filter: blur > 0.2 ? `blur(${blur}px)` : undefined };
  if (k < 2232.5) {
    const top = kf(k, [2201, 2202, 2203, 2205, 2207, 2209, 2211, 2212], [248, 216, 184, 132, 84, 48, 0, -40], LIN);
    const bottom = kf(k, [2201, 2202, 2203, 2205, 2207, 2209, 2211, 2212], [840, 880, 908, 956, 1000, 1032, 1076, 1120], LIN);
    const dy = kf(k, [2204, 2211, 2214, 2217, 2220, 2222, 2224, 2227, 2230, 2233], [31, 30.5, 29.2, 26.6, 18, 7.8, 0, -12.6, -25.7, -38], LIN);
    return (
      <AbsoluteFill>
        <Fill color="#fdfdfd" />
        <div style={wrap}>
          <div style={{ position: "absolute", left: -10, right: -10, top, height: bottom - top, background: "linear-gradient(90deg, rgb(139,118,211), rgb(132,115,200) 25%, rgb(122,110,187) 50%, rgb(130,112,195) 80%, rgb(136,115,204))", boxShadow: "inset 0 0 40px 6px rgba(150,130,226,0.75)" }} />
          <Tracked track={WIN as Track} t={t} style={{ opacity: kf(k, [2202, 2203, 2205, 2207, 2209, 2211, 2214, 2220], [0, 0.24, 0.42, 0.59, 0.72, 0.83, 0.88, 1], LIN) }}>
            <div style={{ ...img("scrW", 1920, 1080), clipPath: "inset(49px 148px 46px 149px round 22px)" }}>
              <div style={{ position: "absolute", left: 0, top: 96, width: 1920, height: 800, overflow: "hidden" }}>
                {/* texto da conversa: mesma placa da janela, com a rolagem medida por cima */}
                <div style={{ position: "absolute", left: 0, top: -96 + 7.2 - 300 / 1.0128 + dy, transformOrigin: "0 0", transform: "translateX(12px) scale(0.98736)" }}>
                  <div style={{ ...img("scrE", 1920, 800), clipPath: "inset(0 345px 0 660px)", mixBlendMode: "darken", ...front(300 + kf(k, [2209, 2214, 2218, 2224, 2230], [35, 48, 75, 160, 260], LIN), 300 + kf(k, [2209, 2214, 2218, 2224, 2230], [78, 98, 128, 225, 335], LIN)) }} />
                </div>
              </div>
            </div>
          </Tracked>
        </div>
      </AbsoluteFill>
    );
  }
  const K = [2233, 2239, 2245, 2251, 2257, 2263, 2269, 2275, 2281, 2287, 2293, 2299, 2305, 2311, 2317, 2323, 2329, 2335, 2341];
  const f0 = kf(k, K, [321, 464, 556, 674, 752, 888, 1001, 1146, 1295, 1406, 1547, 1673, 1813, 1951, 2073, 2175, 2289, 2393, 2500], LIN);
  const f1 = kf(k, K, [461, 533, 658, 778, 869, 1003, 1132, 1253, 1391, 1517, 1659, 1758, 1942, 2053, 2175, 2300, 2377, 2525, 2665], LIN);
  return (
    <AbsoluteFill>
      <Fill color="#fdfdfd" />
      <div style={wrap}>
        <Tracked track={SIDE as Track} t={t}>
          <div style={img("scrS", 560, 1600)} />
        </Tracked>
        <Tracked track={TEXT as Track} t={t}>
          <div style={{ ...img("scrT", 1960, 2900), clipPath: "inset(0 0 0 420px)", ...front(f0 - 25, f1 + 5) }} />
        </Tracked>
      </div>
    </AbsoluteFill>
  );
};

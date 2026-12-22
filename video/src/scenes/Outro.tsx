import React from "react";
import { AbsoluteFill, Easing, Img, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { Cursor } from "../components/Icons";
import { Plate, PlatePart, Track, Tracked } from "../components/Tracked";
import { Wordmark } from "../components/Wordmark";
import TW from "../track/tweet.json";
import { C, INTER } from "../theme";
import { kf } from "../util";
import { useT } from "./common";

export const TWEET: [number, number] = [96.4667, 100.0];
export const END: [number, number] = [99.7, 101.376];

const KF = (k: number, ks: number[], vs: number[]) => kf(k, ks, vs, Easing.linear);
const TR = TW as Track;
const PAPER = "#fefefe";
// coordenadas do tweet (quadro 2955) -> placa
const MX = 60;
const MY = 430;
const Box: React.FC<{ x: number; y: number; w: number; h: number; style?: React.CSSProperties; children?: React.ReactNode }> = ({ x, y, w, h, style, children }) => (
  <div style={{ position: "absolute", left: x + MX, top: y + MY, width: w, height: h, ...style }}>{children}</div>
);

/** 1:36 — o tweet: retuíta, comenta "Parker" e envia. Placas do original sobre o zoom medido. */
export const Tweet: React.FC = () => {
  const k = useT(TWEET[0]) * 30;
  const K = [2894, 2895, 2896, 2899, 2904, 2908, 2912, 2918, 2921, 2925, 2929, 2932, 2938, 2941, 2944, 2950, 2956, 2962, 2966, 2968, 2974, 2982, 2986];
  const cx = KF(k, K, [2060, 1896, 1731, 1160, 760, 640, 606, 606, 545, 426, 345, 325, 328, 560, 893, 1322, 1502, 1554, 1557, 1557, 1612, 1673, 1690]);
  const cy = KF(k, K, [670, 660, 650, 537, 415, 362, 345, 341, 420, 545, 578, 586, 589, 640, 679, 702, 690, 684, 684, 684, 786, 896, 920]);
  const press = Math.min(KF(k, [2914, 2916, 2918, 2921], [1, 0.72, 0.72, 1]), KF(k, [2963.5, 2965, 2967.5, 2970], [1, 0.7, 0.7, 1]));
  const blur = KF(k, [2894, 2896, 2899, 2902, 2991, 2993, 2995, 2998], [3, 1.8, 0.7, 0, 0, 2, 6, 14]);
  const out = KF(k, [2987, 2989, 2991, 2993, 2995, 2998, 3000], [1, 0.985, 0.953, 0.915, 0.858, 0.606, 0.4]);
  const typed = Math.max(0, Math.min(6, Math.floor((Math.round(k) - 2933.6) / 1.05)));
  const posted = Math.round(k) >= 2967;
  // resposta publicada: sobe até o lugar enquanto o cinza some
  const dy = KF(k, [2967, 2968, 2970, 2972, 2974, 2977, 2980], [97, 93, 66, 34, 14, 4, 0]);
  const grey = KF(k, [2967, 2969, 2974, 2979], [1, 0.95, 0.28, 0]);
  const ink = KF(k, [2966, 2968, 2974, 2980], [0.15, 0.38, 0.76, 1]);
  return (
    <AbsoluteFill>
      <Fill color={PAPER} />
      <AbsoluteFill style={{ transformOrigin: "955px 490px", transform: out < 1 ? `scale(${out})` : undefined, filter: blur > 0.1 ? `blur(${blur}px)` : undefined }}>
        <Tracked track={TR} t={k / 30}>
          {!posted ? (
            <>
              <Plate name="twA" track={TR} />
              {k < 2915.5 && (
                <Box x={480} y={300} w={220} h={85}>
                  <Img src={staticFile("media/plates/tw_274.jpg")} style={{ width: "100%", height: "100%" }} />
                </Box>
              )}
              {typed === 0 ? (
                <Box x={280} y={565} w={440} h={60} style={{ overflow: "hidden" }}>
                  <Img src={staticFile("media/plates/tw_post.jpg")} style={{ position: "absolute", left: 0, top: -5, width: 440, height: 65 }} />
                </Box>
              ) : typed < 6 ? (
                <Box x={286 + [0, 30, 53, 68, 91, 114][typed]} y={568} w={150} h={62} style={{ background: PAPER }} />
              ) : null}
              {k < 2894.5 && <Box x={100} y={440} w={1690} h={400} style={{ background: PAPER }} />}
              {k > 2965.5 && <Box x={1380} y={640} w={400} h={110} style={{ background: "rgba(254,254,254,0.42)" }} />}
            </>
          ) : (
            <>
              <Plate name="twB" track={TR} />
              <Box x={60} y={440} w={1760} h={400} style={{ background: PAPER }} />
              <Box x={94} y={479 + dy} w={1712} h={253} style={{ background: `rgba(236,236,236,${grey})`, borderRadius: 24 }} />
              <PlatePart name="twB" track={TR} x={94 + MX} y={479 + MY} w={1712} h={253} style={{ top: 479 + MY + dy, opacity: ink, mixBlendMode: "multiply" }} />
            </>
          )}
        </Tracked>
      </AbsoluteFill>
      <Cursor size={98} style={{ left: cx - 12, top: cy - 8, transformOrigin: "12px 8px", transform: `scale(${press * 0.86}, ${press})`, opacity: KF(k, [2972, 2982, 2986], [1, 0.3, 0]), fontFamily: INTER, filter: blur > 0.5 ? `blur(${blur * 0.5}px)` : "drop-shadow(0 3px 4px rgba(0,0,0,0.3))" }} />
    </AbsoluteFill>
  );
};

/** 1:39 — o tweet recua, desfoca e se dissolve no roxo; o letreiro chega grande e assenta. */
export const End: React.FC = () => {
  const k = useT(END[0]) * 30;
  const scale = KF(k, [2999, 3000, 3002, 3005, 3009, 3015, 3030, 3041], [2.75, 2.32, 1.69, 1.39, 1.17, 1.035, 0.955, 0.945]);
  return (
    <AbsoluteFill style={{ opacity: KF(k, [2995, 2996, 2997, 2998, 2999], [0, 0.2, 0.48, 0.74, 1]) }}>
      <Fill color={C.purpleFlat} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <Wordmark text="Parker" size={196} style={{ transform: `scale(${scale})`, filter: `blur(${KF(k, [2999, 3000, 3002, 3005, 3010, 3016], [7, 5, 3.4, 1.4, 0.5, 0])}px)`, opacity: KF(k, [2998.5, 3000, 3002, 3005, 3009, 3018], [0, 0.55, 0.6, 0.68, 0.78, 1]) }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

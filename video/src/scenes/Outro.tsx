import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { Cursor } from "../components/Icons";
import { Media } from "../components/Media";
import { Wordmark } from "../components/Wordmark";
import { C, INTER } from "../theme";
import { easeInOut, easeOut, kf } from "../util";
import { useT } from "./common";

export const TWEET: [number, number] = [96.4, 99.95];
export const END: [number, number] = [99.7, 101.376];

const ICONS: Record<string, React.ReactNode> = {
  reply: <path d="M4 5h16v11H9l-5 4z" fill="none" strokeWidth={2} strokeLinejoin="round" />,
  rt: <path d="M7 4 3 8l4 4M3 8h12a4 4 0 0 1 4 4v1M17 20l4-4-4-4M21 16H9a4 4 0 0 1-4-4v-1" fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />,
  like: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" strokeWidth={2} strokeLinejoin="round" />,
  save: <path d="M6 3h12v18l-6-4-6 4z" strokeWidth={2} strokeLinejoin="round" />,
  chart: <path d="M5 20V10M12 20V4M19 20v-8" fill="none" strokeWidth={2.4} strokeLinecap="round" />,
};

const Icon: React.FC<{ name: string; color: string; size?: number; filled?: boolean }> = ({ name, color, size = 40, filled }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} stroke={color} fill={filled ? color : "none"}>
    {ICONS[name]}
  </svg>
);

const Stat: React.FC<{ icon: string; value: string; color?: string; x: number; filled?: boolean }> = ({ icon, value, color = "#536471", x, filled }) => (
  <div style={{ position: "absolute", left: x, top: 320, display: "flex", alignItems: "center", gap: 10, fontSize: 38, color }}>
    <Icon name={icon} color={color} filled={filled} />
    {value}
  </div>
);

/** 1:36 — tweet: retuíta, comenta "Parker" e envia. */
export const Tweet: React.FC = () => {
  const t = useT(TWEET[0]);
  const enter = kf(t, [96.4, 96.75], [0, 1], easeOut);
  const s = kf(t, [96.4, 96.75, 99.75], [1.25, 1.0, 1.03], easeInOut);
  const rt = t > 97.0;
  const typed = "Parker".slice(0, Math.floor(kf(t, [97.75, 98.1], [0, 6], (x) => x)));
  const posted = t > 98.85;
  const cx = kf(t, [96.4, 96.9, 97.0, 97.5, 97.7, 98.2, 98.55, 98.9, 99.3], [1000, 540, 540, 430, 430, 780, 1560, 1560, 1700], easeInOut);
  const cy = kf(t, [96.4, 96.9, 97.0, 97.5, 97.7, 98.2, 98.55, 98.9, 99.3], [400, 335, 335, 600, 600, 900, 695, 695, 800], easeInOut);
  const click = (t > 96.95 && t < 97.08) || (t > 98.55 && t < 98.7);
  return (
    <AbsoluteFill>
      <Fill color="#fff" />
      <div style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, transform: `scale(${s})`, transformOrigin: "50% 40%", fontFamily: INTER, color: "#0f1419", opacity: enter }}>
        <div style={{ position: "absolute", left: 40, top: -20, width: 1810, bottom: -40, borderLeft: "1px solid #eff3f4", borderRight: "1px solid #eff3f4" }} />
        <div style={{ position: "absolute", left: 142, top: -300, width: 1608, height: 576, borderRadius: 32, overflow: "hidden" }}>
          <div style={{ position: "absolute", inset: 0, background: "#3b3a36" }} />
          <Img src={staticFile("media/tweet.jpg")} style={{ position: "absolute", left: 0, bottom: 0, width: "100%", height: 272, objectFit: "cover" }} />
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(0,0,0,0) 40%, rgba(0,0,0,0.25))" }} />
        </div>
        <Stat icon="reply" value="340" x={150} />
        <Stat icon="rt" value={rt ? "275" : "274"} x={500} color={rt ? "#00ba7c" : "#536471"} />
        <Stat icon="like" value="975" x={870} color="#f91880" filled />
        <Stat icon="save" value="1.1k" x={1270} color="#1d9bf0" filled />
        <Stat icon="chart" value="" x={1640} />
        <div style={{ position: "absolute", left: 140, right: 170, top: 420, borderTop: "1px solid #eff3f4" }} />
        {!posted ? (
          <>
            <div style={{ position: "absolute", left: 140, top: 520, width: 124, height: 124, borderRadius: 62, overflow: "hidden" }}>
              <Media seed={3} kind="face" />
            </div>
            <div style={{ position: "absolute", left: 300, top: 515, fontSize: 34 }}>
              Replying to <span style={{ color: "#1d9bf0" }}>@yourhandle</span>
            </div>
            <div style={{ position: "absolute", left: 300, top: 570, fontSize: 40, color: typed ? "#0f1419" : "#8b98a5" }}>{typed || "Post Your Reply"}</div>
            <div style={{ position: "absolute", left: 312, top: 670, display: "flex", gap: 46 }}>
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} style={{ width: 34, height: 34, borderRadius: 8, border: "3px solid #1d9bf0" }} />
              ))}
            </div>
            <div style={{ position: "absolute", left: 1384, top: 650, width: 364, height: 86, borderRadius: 43, background: "#1d9bf0", color: "#fff", fontSize: 40, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", opacity: typed ? 1 : 0.95 }}>
              Reply
            </div>
          </>
        ) : (
          <div style={{ position: "absolute", left: 140, top: 470, right: 170, height: 230, background: "#f7f9f9", borderRadius: 8, opacity: kf(t, [98.85, 99.05], [0, 1]) }}>
            <div style={{ position: "absolute", left: 30, top: 34, width: 110, height: 110, borderRadius: 55, overflow: "hidden" }}>
              <Media seed={3} kind="face" />
            </div>
            <div style={{ position: "absolute", left: 170, top: 30, fontSize: 34 }}>
              <b>Jane Doe</b> <span style={{ color: "#536471" }}>@janedoe · Now</span>
            </div>
            <div style={{ position: "absolute", left: 170, top: 80, fontSize: 36 }}>Parker</div>
            <div style={{ position: "absolute", left: 170, top: 150, display: "flex", gap: 160, color: "#536471", fontSize: 30 }}>
              <Icon name="reply" color="#536471" size={32} />
              <Icon name="rt" color="#536471" size={32} />
              <Icon name="like" color="#536471" size={32} />
              <Icon name="chart" color="#536471" size={32} />
            </div>
          </div>
        )}
        <Cursor size={64} style={{ left: cx, top: cy, transform: `scale(${click ? 0.85 : 1})` }} />
      </div>
    </AbsoluteFill>
  );
};

/** 1:39 — encerramento com o letreiro. */
export const End: React.FC = () => {
  const t = useT(END[0]);
  // medido no original: o tweet fica até ~99,9 s, corte seco para o roxo, e o logo
  // entra grande (~930 px) em 100,0 s e encolhe rápido até ~600 px em 100,4 s
  const cut = t >= 99.9 ? 1 : 0;
  const p = kf(t, [100.0, 100.45, 101.376], [0, 0.93, 1], easeOut);
  return (
    <AbsoluteFill style={{ opacity: cut }}>
      <Fill color={C.purpleFlat} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <Wordmark
          text="Parker"
          size={196}
          style={{ transform: `scale(${1.58 - 0.6 * p})`, filter: `blur(${kf(t, [100.0, 100.2], [3, 0])}px)`, opacity: kf(t, [99.97, 100.05], [0, 1]) }}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

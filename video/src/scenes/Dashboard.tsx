import React from "react";
import { AbsoluteFill } from "remotion";
import { Checker } from "../components/Background";
import { Badge, ParkerSidebar, Window } from "../components/AppUI";
import { MascotHead } from "../components/Mascot";
import { FacebookIcon, MetaIcon, RedditIcon, TikTokIcon, YouTubeIcon } from "../components/Icons";
import { easeOut, kf, easeInOut, pop } from "../util";
import { useT } from "./common";

export const DASHBOARD: [number, number] = [26.7, 29.1];
export const INTEGRATIONS: [number, number] = [29.0, 33.5];

const ROWS: [string, string][] = [
  ["Facebook Ads", "2,017 ads reviewed and ready for insights"],
  ["Ad Comments", "1,302 comments across 313 ads analysed"],
  ["Brand Context", "Brand context ready for strategic planning"],
  ["Brand Persona", "Brand persona ready for creative briefs"],
  ["Customer Reviews", "1,349 reviews processed and ready for insights"],
];

export const DashboardWindow: React.FC = () => (
  <Window w={1700} h={1020}>
    <ParkerSidebar active="Overview" width={300} />
    <div style={{ flex: 1, padding: "34px 44px" }}>
      <div style={{ fontSize: 36, fontWeight: 600 }}>Scentless</div>
      <div style={{ fontSize: 26, color: "#8a8a94", marginTop: 4 }}>Your brand dashboard and data overview</div>
      <div style={{ marginTop: 26, display: "flex", flexDirection: "column", gap: 20 }}>
        {ROWS.map(([a, b]) => (
          <div key={a} style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 17 }}>
                <span style={{ width: 16, height: 16, borderRadius: 8, border: "2px solid #555", display: "inline-block" }} />
                {a} <Badge>Completed</Badge>
              </div>
              <div style={{ fontSize: 14, color: "#666", marginTop: 6, marginLeft: 26 }}>{b}</div>
            </div>
            <div style={{ fontSize: 13, color: "#999" }}>View {a.split(" ")[1] ?? a} ›</div>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 34, fontSize: 18, fontWeight: 600, display: "flex", justifyContent: "space-between" }}>
        <span>Continue the conversation</span>
        <span style={{ color: "#4f7cf7", fontSize: 14 }}>View all ›</span>
      </div>
      <div style={{ display: "flex", gap: 18, marginTop: 16 }}>
        {[
          ["Hook Build Plan", "give me HOOK BUILD PLAN", "Jan 3, 4:33 PM"],
          ["Five Viral Ad Ideas This Week", "Hey Parker, what are 5 viral ads I could make this week?", "Jan 2, 8:26 PM"],
          ["Scentless Top 10 TikTok Meta Angles", "Pick out the 10 BEST angles for tiktok/meta ads based on Sce...", "Dec 22, 11:10 PM"],
        ].map(([a, b, d]) => (
          <div key={a} style={{ flex: 1, border: "1px solid #ececf0", borderRadius: 12, padding: 16, minHeight: 120 }}>
            <div style={{ fontSize: 12, color: "#999", textAlign: "right" }}>{d}</div>
            <div style={{ fontSize: 16, fontWeight: 600, marginTop: 10 }}>{a}</div>
            <div style={{ fontSize: 13, color: "#666", marginTop: 6 }}>{b}</div>
          </div>
        ))}
      </div>
    </div>
  </Window>
);

/** 0:26 — painel do app gira em 3D até ficar de frente. */
export const Dashboard: React.FC = () => {
  const t = useT(DASHBOARD[0]);
  const scale = kf(t, [26.7, 27.3, 28.0, 28.5, 29.0], [2.6, 1.9, 1.1, 0.86, 0.8], easeOut);
  const rotY = kf(t, [26.7, 27.3, 28.0, 28.5], [38, 22, 8, -6], easeOut);
  const rotX = kf(t, [26.7, 27.3, 28.0, 28.5], [10, 16, 10, 4], easeOut);
  const rotZ = kf(t, [26.7, 27.3, 28.0, 28.5], [14, 14, 4, -2], easeOut);
  const tx = kf(t, [26.7, 27.3, 28.0, 28.5], [500, 280, 140, 0], easeOut);
  const ty = kf(t, [26.7, 27.3, 28.0, 28.5], [500, 420, 180, 0], easeOut);
  const blur = kf(t, [26.7, 27.2, 27.6], [14, 3, 0]) + kf(t, [28.0, 28.4], [0, 1.2]);
  const out = kf(t, [28.85, 29.1], [1, 0], easeInOut);
  return (
    <AbsoluteFill>
      <Checker />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", perspective: 2200, opacity: out }}>
        <div style={{ transform: `translate(${tx}px, ${ty}px) scale(${scale}) rotateX(${rotX}deg) rotateY(${rotY}deg) rotateZ(${rotZ}deg)`, filter: `blur(${blur}px)` }}>
          <div style={{ position: "relative", width: 1700, height: 1020 }}>
            <DashboardWindow />
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const NODES = [
  { x: 960, y: 104, Icon: FacebookIcon, from: [300, 520] },
  { x: 550, y: 400, Icon: MetaIcon, from: [180, 560] },
  { x: 1370, y: 404, Icon: TikTokIcon, from: [80, -200] },
  { x: 704, y: 884, Icon: YouTubeIcon, from: [80, 400] },
  { x: 1212, y: 884, Icon: RedditIcon, from: [160, -140] },
];

/** Curva em "S" do mascote até cada ícone. */
const wire = (x1: number, y1: number, x2: number, y2: number) => {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  return `M${x1} ${y1} C${x1 + (mx - x1) * 0.2} ${my} ${mx} ${y1 + (y2 - y1) * 0.15} ${mx} ${my} S${x2 - (x2 - mx) * 0.2} ${y2} ${x2} ${y2}`;
};

/** 0:29 — mascote no centro, ícones das fontes de dados se espalham e se conectam. */
export const Integrations: React.FC = () => {
  const t = useT(INTEGRATIONS[0]);
  const mUp = kf(t, [29.0, 29.45], [0, 1], easeOut);
  const mSize = kf(t, [29.0, 29.45, 29.9, 30.6], [380, 520, 440, 190], easeOut);
  const mY = kf(t, [29.0, 29.45, 29.9, 30.6], [960, 450, 470, 510], easeOut);
  const mx = kf(t, [29.9, 30.6], [960, 960]);
  const spread = (i: number) => kf(t, [29.85 + i * 0.05, 30.65 + i * 0.05], [0, 1], easeOut);
  const draw = kf(t, [30.75, 31.6], [0, 1], easeInOut);
  const wipe = kf(t, [33.25, 33.6], [0, 1], easeInOut);
  return (
    <AbsoluteFill>
      <Checker />
      <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
        {NODES.map((n, i) => {
          const sx = mx + (n.x > mx ? 70 : n.x < mx ? -70 : 0);
          const sy = 510 + (n.y > 510 ? 70 : -70);
          const ex = n.x + (n.y === 104 ? 0 : n.x > mx ? -56 : 56);
          const ey = n.y + (n.y === 104 ? 56 : n.y > 510 ? -56 : 0);
          return (
            <g key={i}>
              <path d={wire(sx, sy, ex, ey)} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth={3} strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - draw} />
              <rect x={ex - 7} y={ey - 7} width={14} height={14} rx={3} fill="#cfc8f2" opacity={draw} />
            </g>
          );
        })}
      </svg>
      {NODES.map((n, i) => {
        const p = spread(i);
        const x = mx + (n.x - mx) * p + n.from[0] * (1 - p) * 0.3;
        const y = 510 + (n.y - 510) * p;
        const s = 0.5 + 0.5 * pop(t, 29.85 + i * 0.05, 0.6, 0.45);
        return (
          <div key={i} style={{ position: "absolute", left: x - 46, top: y - 46, opacity: kf(p, [0, 0.1], [0, 1]), transform: `scale(${s}) rotate(${(1 - p) * -20}deg)` }}>
            <n.Icon size={92} />
          </div>
        );
      })}
      <div style={{ position: "absolute", left: mx - mSize / 2, top: mY - mSize / 2, opacity: mUp, transform: `rotate(${(1 - mUp) * -25}deg)` }}>
        <MascotHead size={mSize} />
      </div>
      <AbsoluteFill style={{ background: `linear-gradient(180deg, rgba(255,255,255,${wipe}) 0%, rgba(255,255,255,${Math.min(1, wipe * 1.6)}) 40%, #fff 100%)`, opacity: wipe }} />
    </AbsoluteFill>
  );
};

import React from "react";
import { Track, toCss, trackRelative } from "../components/Tracked";
import DASH_TRACK from "../track/dash.json";
import { AbsoluteFill } from "remotion";
import { Checker } from "../components/Background";
import { Badge, ParkerSidebar, Window } from "../components/AppUI";
import { MascotHead } from "../components/Mascot";
import { FacebookIcon, MetaIcon, RedditIcon, TikTokIcon, YouTubeIcon } from "../components/Icons";
import { easeOut, kf, easeInOut, pop } from "../util";
import { useT } from "./common";

export const DASHBOARD: [number, number] = [26.7, 29.1];
export const INTEGRATIONS: [number, number] = [29.0, 33.9];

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
  // Câmera medida no original: começa colada no logo/menu (canto superior esquerdo),
  // recua até a janela inteira em 28,5 s e a janela sai encolhendo para cima.
  // Em cada keyframe, o ponto F da janela (px locais) fica no ponto P da tela; as
  // rotações giram em torno de F, então não deslocam o enquadramento.
  const K = [26.7, 27.16, 27.62, 28.08, 28.54, 29.0, 29.2];
  const fX = kf(t, K, [40, 40, 80, 40, 850, 850, 850], easeInOut);
  const fY = kf(t, K, [30, 30, 90, 30, 510, 510, 510], easeInOut);
  const pX = kf(t, K, [100, 380, 360, 300, 975, 1005, 1010], easeInOut);
  const pY = kf(t, K, [900, 60, 90, 60, 540, 372, 250], easeInOut);
  const scale = kf(t, K, [3.6, 3.3, 2.6, 1.6, 0.93, 0.65, 0.55], easeInOut);
  const rotZ = kf(t, K, [16, 12, 10, 6, 2, 4, 5], easeInOut);
  const rotY = kf(t, K, [26, 20, 15, 9, 2, -6, -8], easeInOut);
  const rotX = kf(t, K, [8, 12, 10, 7, 3, 10, 12], easeInOut);
  // câmera rastreada do original (src/track/dash.json) de 26,9 a 28,95 s; a janela foi
  // alinhada à do original em 28,54 s (cantos medidos). Depois a janela sobe encolhendo.
  const cam = toCss(trackRelative(DASH_TRACK as Track, Math.min(28.95, Math.max(27.0, t)), 28.54, [0.9053, -0.0451, 210, -0.01294, 0.9049, 120, 0, 0, 1]));
  const exitS = kf(t, [28.95, 29.05, 29.2], [1, 0.8, 0.5], easeInOut);
  const exitY = kf(t, [28.95, 29.05, 29.2], [0, -120, -450], easeInOut);
  const blur = kf(t, [26.7, 27.0, 27.16], [16, 2, 0]) + kf(t, [28.8, 29.1], [0, 2]);
  const out = kf(t, [29.08, 29.2], [1, 0], easeInOut);
  return (
    <AbsoluteFill>
      <Checker />
      <AbsoluteFill style={{ opacity: out, transformOrigin: "975px 540px", transform: `translateY(${exitY}px) scale(${exitS})` }}>
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: 1700,
            height: 1020,
            transformOrigin: "0 0",
            transform: cam,
            filter: `blur(${blur}px)`,
          }}
        >
          <DashboardWindow />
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
  const MK = [29.0, 29.45, 30.0, 30.5, 31.0, 31.5];
  const mSize = kf(t, MK, [380, 520, 360, 240, 220, 200], easeOut);
  const mY = kf(t, MK, [960, 450, 480, 510, 522, 522], easeOut);
  const mx = kf(t, [29.9, 30.6], [960, 960]);
  const spread = (i: number) => kf(t, [29.85 + i * 0.05, 30.65 + i * 0.05], [0, 1], easeOut);
  const draw = kf(t, [30.75, 31.6], [0, 1], easeInOut);
  const wipe = kf(t, [33.45, 33.82], [0, 1], easeInOut);
  // o hub sobe enquanto o degradê branco cobre a tela
  const hubUp = kf(t, [33.3, 33.85], [0, -420], easeInOut);
  return (
    <AbsoluteFill>
      {/* o fundo só cobre o Dashboard depois que a janela dele sai */}
      <Checker style={{ opacity: kf(t, [29.05, 29.18], [0, 1]) }} />
      <AbsoluteFill style={{ transform: `translateY(${hubUp}px)` }}>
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
        // no original os ícones entram orbitando o mascote no sentido horário, grandes,
        // e assentam (ângulos medidos em 30,0 / 30,5 / 31,0 s)
        const cyc = 522;
        const ang = Math.atan2(n.y - cyc, n.x - mx);
        const rad = Math.hypot(n.x - mx, n.y - cyc);
        const lag = kf(t, [29.85 + i * 0.04, 30.5 + i * 0.04, 31.0 + i * 0.03, 31.5], [150, 32, 14, 0], easeOut);
        const a2 = ang - (lag * Math.PI) / 180;
        const r2 = rad * kf(t, [29.85, 30.5, 31.5], [1.0, 0.85, 1.0], easeInOut);
        const x = mx + Math.cos(a2) * r2;
        const y = cyc + Math.sin(a2) * r2;
        const s = kf(t, [29.85, 30.5, 31.0, 31.5], [1.7, 1.55, 1.15, 1.0], easeOut);
        return (
          <div key={i} style={{ position: "absolute", left: x - 46, top: y - 46, opacity: kf(p, [0, 0.1], [0, 1]), transform: `scale(${s}) rotate(${(1 - p) * -20}deg)` }}>
            <n.Icon size={92} />
          </div>
        );
      })}
      <div style={{ position: "absolute", left: mx - mSize / 2, top: mY - mSize / 2, opacity: mUp, transform: `rotate(${(1 - mUp) * -25}deg)` }}>
        <MascotHead size={mSize} />
      </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: `linear-gradient(180deg, rgba(255,255,255,${wipe}) 0%, rgba(255,255,255,${Math.min(1, wipe * 1.6)}) 40%, #fff 100%)`, opacity: wipe }} />
    </AbsoluteFill>
  );
};

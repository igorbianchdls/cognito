import React from "react";
import { INTER } from "../theme";

const gray = "#6b6b76";

const Dot: React.FC<{ c?: string; s?: number }> = ({ c = "#9a9aa5", s = 14 }) => (
  <div style={{ width: s, height: s, borderRadius: 4, border: `2px solid ${c}`, flexShrink: 0 }} />
);

export const ParkerLogo: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "Georgia, serif", fontSize: size, color: "#222" }}>
    <svg viewBox="0 0 20 20" width={size} height={size}>
      <path d="M3 9C3 4 7 2 11 2s6 3 6 6l-2 1c-2-2-6-2-9 0z" fill="#111" />
      <path d="M5 9c0 6 3 9 6 9s5-3 5-8" fill="none" stroke="#111" strokeWidth={1.6} />
    </svg>
    Parker
  </div>
);

const NavItem: React.FC<{ label: string; active?: boolean; indent?: boolean; flask?: boolean }> = ({ label, active, indent, flask }) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      gap: 12,
      padding: "9px 12px",
      marginLeft: indent ? 14 : 0,
      borderRadius: 8,
      background: active ? "#1d1d22" : "transparent",
      color: active ? "#fff" : indent ? gray : "#3a3a44",
      fontSize: 15,
    }}
  >
    <Dot c={active ? "#fff" : "#a5a5af"} s={13} />
    {label}
    {flask && <span style={{ color: "#6b5cd6", fontSize: 13 }}>⚗</span>}
  </div>
);

export const ParkerSidebar: React.FC<{ active?: string; width?: number }> = ({ active = "Overview", width = 250 }) => (
  <div
    style={{
      width,
      flexShrink: 0,
      borderRight: "1px solid #ececf0",
      padding: "18px 14px",
      display: "flex",
      flexDirection: "column",
      gap: 2,
      fontFamily: INTER,
      background: "#fbfbfc",
    }}
  >
    <div style={{ marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <ParkerLogo />
      <Dot s={14} />
    </div>
    <NavItem label="Overview" active={active === "Overview"} />
    <NavItem label="Chat" active={active === "Chat"} />
    <NavItem label="Research" />
    <NavItem label="Customer Reviews" indent />
    <NavItem label="Ad Comments" indent />
    <NavItem label="TikTok" indent active={active === "TikTok"} />
    <NavItem label="Competitors" indent flask />
    <NavItem label="Reddit" indent flask />
    <NavItem label="Ideas" flask />
    <NavItem label="Performance" />
    <NavItem label="Settings" />
    <div style={{ flex: 1 }} />
    <div style={{ fontSize: 12, color: gray, padding: "6px 12px" }}>Organization</div>
    <div style={{ fontSize: 14, color: "#222", padding: "0 12px 10px", fontWeight: 600 }}>Shown Media</div>
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 12px" }}>
      <div style={{ width: 26, height: 26, borderRadius: 6, background: "#6b5cd6", color: "#fff", fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>S</div>
      <div style={{ fontSize: 14, fontWeight: 600 }}>Scentless</div>
    </div>
  </div>
);

export const Window: React.FC<{
  w: number;
  h: number;
  children: React.ReactNode;
  style?: React.CSSProperties;
  radius?: number;
}> = ({ w, h, children, style, radius = 18 }) => (
  <div
    style={{
      position: "absolute",
      width: w,
      height: h,
      background: "#fff",
      borderRadius: radius,
      overflow: "hidden",
      display: "flex",
      fontFamily: INTER,
      color: "#1b1b22",
      boxShadow: "0 30px 80px rgba(30,20,80,0.25), 0 0 0 1px rgba(0,0,0,0.04)",
      ...style,
    }}
  >
    {children}
  </div>
);

export const Badge: React.FC<{ children: React.ReactNode; color?: string; bg?: string }> = ({ children, color = "#16a34a", bg = "#dcfce7" }) => (
  <span style={{ background: bg, color, fontSize: 12, fontWeight: 600, padding: "2px 8px", borderRadius: 6 }}>{children}</span>
);

/** Linhas de texto "fingidas" para documentos densos. */
export const TextLines: React.FC<{ n: number; seed?: number; color?: string; h?: number; gap?: number }> = ({
  n,
  seed = 1,
  color = "#c9c9d1",
  h = 5,
  gap = 5,
}) => (
  <div style={{ display: "flex", flexDirection: "column", gap }}>
    {Array.from({ length: n }).map((_, i) => (
      <div key={i} style={{ height: h, borderRadius: h, background: color, width: `${i === n - 1 ? 45 + ((seed * 37 + i * 11) % 30) : 82 + ((seed * 13 + i * 7) % 18)}%` }} />
    ))}
  </div>
);

/** Página de roteiro UGC (papel branco). */
export const ScriptDoc: React.FC<{ w: number; variant?: number; title?: string; style?: React.CSSProperties }> = ({
  w,
  variant = 0,
  title,
  style,
}) => {
  const s = w / 500;
  const v = variant % 3;
  return (
    <div
      style={{
        position: "absolute",
        width: w,
        height: w * 1.3,
        background: "#fff",
        boxShadow: `0 ${8 * s}px ${30 * s}px rgba(0,0,0,0.12), 0 0 0 ${s}px rgba(0,0,0,0.05)`,
        padding: `${34 * s}px ${34 * s}px`,
        fontFamily: INTER,
        fontSize: 11 * s,
        color: "#333",
        boxSizing: "border-box",
        overflow: "hidden",
        ...style,
      }}
    >
      {v === 0 && (
        <>
          <div style={{ textAlign: "center", fontWeight: 700, fontSize: 19 * s, marginBottom: 14 * s }}>{title ?? "UGC Ad Script"}</div>
          <div style={{ fontWeight: 700, fontStyle: "italic", fontSize: 10 * s, marginBottom: 8 * s }}>FlowState Focus | 30-Second Ad</div>
          <div style={{ border: `${s}px solid #ccc`, margin: `0 ${30 * s}px ${18 * s}px` }}>
            {["Product", "Format", "Platform", "Creator Type", "Date"].map((k, i) => (
              <div key={k} style={{ display: "flex", borderTop: i ? `${s}px solid #ddd` : undefined, fontSize: 8 * s }}>
                <div style={{ width: "34%", padding: 3 * s, fontWeight: 600, background: "#f6f6f6" }}>{k}:</div>
                <div style={{ padding: 3 * s, color: "#555" }}>{["FlowState Focus", "30-second UGC vertical video (9:16)", "TikTok, Instagram Reels, YouTube Shorts", "Female, 25-35, wellness niche", "January 02, 2026"][i]}</div>
              </div>
            ))}
          </div>
          {["Concept Overview", "HOOK (0-3 seconds)", "PROBLEM (3-10 seconds)", "SOLUTION (10-18 seconds)"].map((h, i) => (
            <div key={h} style={{ marginBottom: 10 * s }}>
              <div style={{ color: "#2f56a6", fontWeight: 700, fontSize: 10 * s, marginBottom: 4 * s }}>{h}</div>
              <TextLines n={i === 0 ? 3 : 2} seed={i + 2} h={3.2 * s} gap={3 * s} color="#b9b9c2" />
            </div>
          ))}
        </>
      )}
      {v === 1 && (
        <>
          <div style={{ color: "#2f56a6", fontWeight: 700, fontSize: 11 * s, marginBottom: 6 * s }}>Production Notes</div>
          <TextLines n={8} seed={3} h={3 * s} gap={4 * s} color="#9a9aa5" />
          <div style={{ color: "#2f56a6", fontWeight: 700, fontSize: 10 * s, margin: `${18 * s}px 0 ${6 * s}px` }}>Suggested Shot List</div>
          <div style={{ border: `${s}px solid #ccc`, marginTop: 6 * s }}>
            <div style={{ height: 12 * s, background: "#2f4f8f" }} />
            {Array.from({ length: 9 }).map((_, i) => (
              <div key={i} style={{ height: 11 * s, borderTop: `${s}px solid #ddd`, display: "flex", alignItems: "center", padding: `0 ${4 * s}px` }}>
                <div style={{ height: 3 * s, width: `${50 + ((i * 17) % 30)}%`, background: "#c2c2ca", borderRadius: 2 }} />
              </div>
            ))}
          </div>
          <div style={{ color: "#2f56a6", fontWeight: 700, fontSize: 10 * s, marginTop: 14 * s }}>Key Messaging Points</div>
        </>
      )}
      {v === 2 && (
        <>
          <div style={{ fontWeight: 700, fontSize: 12 * s, marginBottom: 8 * s }}>{title ?? "Ad 2 NEW"}</div>
          <TextLines n={5} seed={variant} h={3 * s} gap={4 * s} color="#8d8d97" />
          <div style={{ height: 10 * s }} />
          <TextLines n={6} seed={variant + 5} h={3 * s} gap={4 * s} color="#a8a8b2" />
          <div style={{ color: "#2f56a6", fontSize: 8 * s, margin: `${10 * s}px 0` }}>https://app.foreplay.co/share/ads/…</div>
          <div style={{ border: `${s}px solid #999`, display: "grid", gridTemplateColumns: "1fr 1fr 1fr" }}>
            {Array.from({ length: 9 }).map((_, i) => (
              <div key={i} style={{ height: i < 3 ? 10 * s : 34 * s, borderRight: `${s}px solid #bbb`, borderTop: i >= 3 ? `${s}px solid #bbb` : undefined, padding: 3 * s }}>
                {i >= 3 && i % 3 === 0 && <TextLines n={4} seed={i} h={2.4 * s} gap={2.4 * s} color="#9a9aa5" />}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

import React from "react";
import { INTER } from "../theme";
import { BriefBody, PRODUCTION_NOTES, SCRIPT_META, SCRIPT_SECTIONS, SHOT_LIST } from "./DocContent";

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
          <div style={{ fontWeight: 700, fontStyle: "italic", fontSize: 9 * s, marginBottom: 8 * s }}>FlowState Focus | 30-Second Ad</div>
          <div style={{ border: `${s}px solid #bbb`, margin: `0 ${30 * s}px ${18 * s}px` }}>
            {SCRIPT_META.map(([k, val], i) => (
              <div key={k} style={{ display: "flex", borderTop: i ? `${s}px solid #ccc` : undefined, fontSize: 7.5 * s }}>
                <div style={{ width: "30%", padding: 3.5 * s, fontWeight: 700, background: "#f1f1f1", borderRight: `${s}px solid #ccc` }}>{k}:</div>
                <div style={{ padding: 3.5 * s, color: "#333" }}>{val}</div>
              </div>
            ))}
          </div>
          {SCRIPT_SECTIONS.map(([h, body, visual]) => (
            <div key={h} style={{ marginBottom: 10 * s }}>
              <div style={{ color: "#2f56a6", fontWeight: 700, fontSize: 10 * s, marginBottom: 4 * s }}>{h}</div>
              <div style={{ fontSize: 7.3 * s, lineHeight: 1.35, color: "#222", paddingLeft: h === "Concept Overview" ? 0 : 10 * s, textAlign: h === "Concept Overview" ? "justify" : undefined }}>{body}</div>
              {visual && <div style={{ fontSize: 5.6 * s, lineHeight: 1.3, color: "#888", paddingLeft: 10 * s, marginTop: 3 * s }}>{visual}</div>}
            </div>
          ))}
        </>
      )}
      {v === 1 && (
        <>
          <div style={{ color: "#2f56a6", fontWeight: 700, fontSize: 11 * s, marginBottom: 6 * s }}>Production Notes</div>
          {PRODUCTION_NOTES.map((x) => (
            <div key={x} style={{ fontSize: 8 * s, color: "#222", marginBottom: 7 * s }}>• {x}</div>
          ))}
          <div style={{ color: "#2f56a6", fontWeight: 700, fontSize: 10.5 * s, margin: `${18 * s}px 0 ${6 * s}px` }}>Suggested Shot List</div>
          <div style={{ border: `${s}px solid #aaa`, margin: `${6 * s}px ${36 * s}px 0`, fontSize: 7 * s }}>
            <div style={{ display: "flex", background: "#2f56a6", color: "#fff", fontWeight: 700 }}>
              <div style={{ width: "10%", padding: 4 * s }}>Shot</div>
              <div style={{ flex: 1, padding: 4 * s, borderLeft: `${s}px solid #7f9bd0` }}>Description</div>
              <div style={{ width: "18%", padding: 4 * s, borderLeft: `${s}px solid #7f9bd0` }}>Duration</div>
            </div>
            {SHOT_LIST.map(([d, dur], i) => (
              <div key={i} style={{ display: "flex", borderTop: `${s}px solid #bbb` }}>
                <div style={{ width: "10%", padding: 4 * s }}>{i + 1}</div>
                <div style={{ flex: 1, padding: 4 * s, borderLeft: `${s}px solid #bbb` }}>{d}</div>
                <div style={{ width: "18%", padding: 4 * s, borderLeft: `${s}px solid #bbb` }}>{dur}</div>
              </div>
            ))}
          </div>
          <div style={{ color: "#2f56a6", fontWeight: 700, fontSize: 10.5 * s, marginTop: 16 * s }}>Key Messaging Points</div>
        </>
      )}
      {v === 2 && (
        <>
          <div style={{ fontWeight: 600, fontSize: 13 * s, marginBottom: 8 * s }}>{title ?? "Ad 2 NEW"}</div>
          <BriefBody n={Math.floor(variant / 3) + 1} fontSize={6.4 * s} />
        </>
      )}
    </div>
  );
};

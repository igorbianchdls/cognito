import React from "react";

/** Bolha de vidro com o logo de um cliente. */
export const GlassBubble: React.FC<{ size: number; children?: React.ReactNode; style?: React.CSSProperties }> = ({
  size,
  children,
  style,
}) => (
  <div
    style={{
      position: "absolute",
      width: size,
      height: size,
      marginLeft: -size / 2,
      marginTop: -size / 2,
      borderRadius: "50%",
      background:
        "radial-gradient(circle at 50% 38%, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.06) 55%, rgba(255,255,255,0.22) 100%)",
      border: `${Math.max(1.5, size * 0.012)}px solid rgba(255,255,255,0.55)`,
      boxShadow: `0 ${size * 0.06}px ${size * 0.14}px rgba(60,40,140,0.28), inset 0 ${size * 0.03}px ${size * 0.06}px rgba(255,255,255,0.35), inset 0 ${-size * 0.04}px ${size * 0.08}px rgba(90,70,180,0.25)`,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      color: "#fff",
      overflow: "hidden",
      ...style,
    }}
  >
    <div
      style={{
        position: "absolute",
        top: size * 0.06,
        left: size * 0.2,
        width: size * 0.6,
        height: size * 0.28,
        borderRadius: "50%",
        background: "radial-gradient(ellipse at 50% 30%, rgba(255,255,255,0.55), rgba(255,255,255,0) 70%)",
      }}
    />
    <div style={{ position: "relative", fontSize: size * 0.2, display: "flex", alignItems: "center", justifyContent: "center" }}>
      {children}
    </div>
  </div>
);

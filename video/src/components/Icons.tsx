import React from "react";

type P = { size: number; style?: React.CSSProperties };

const Tile: React.FC<P & { bg: string; children: React.ReactNode }> = ({ size, bg, style, children }) => (
  <div
    style={{
      width: size,
      height: size,
      borderRadius: size * 0.12,
      background: bg,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      boxShadow: `0 ${size * 0.06}px ${size * 0.14}px rgba(30,20,80,0.28)`,
      ...style,
    }}
  >
    {children}
  </div>
);






export const Cursor: React.FC<{ size: number; hand?: boolean; style?: React.CSSProperties }> = ({ size, hand, style }) =>
  hand ? (
    <svg viewBox="0 0 32 32" width={size} height={size} style={{ position: "absolute", overflow: "visible", ...style }}>
      <path
        d="M11 14V6.5a2 2 0 0 1 4 0V13V4.5a2 2 0 0 1 4 0V13V6a2 2 0 0 1 4 0v8.5V9a2 2 0 0 1 4 0v10c0 5-3 9-8.5 9h-1.5c-3 0-5-1.3-6.6-3.6L5 18.2a2 2 0 0 1 3.2-2.4L11 19z"
        fill="#fff"
        stroke="#111"
        strokeWidth={1.6}
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" width={size} height={size} style={{ position: "absolute", overflow: "visible", filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.35))", ...style }}>
      <path d="M3 2l15 9.5-6.6 1.4L15.6 21l-3 1.4-4.1-8.2L3 18.6z" fill="#111" stroke="#fff" strokeWidth={1.4} strokeLinejoin="round" />
    </svg>
  );


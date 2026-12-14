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

export const FacebookIcon: React.FC<P> = ({ size, style }) => (
  <Tile size={size} bg="#5546A8" style={style}>
    <svg viewBox="0 0 24 24" width={size * 0.62} fill="#fff">
      <path d="M14 8h3V4h-3c-2.8 0-4.5 1.8-4.5 4.6V11H7v4h2.5v9h4v-9h3l.5-4h-3.5V9c0-.6.4-1 1-1z" />
    </svg>
  </Tile>
);

export const TikTokIcon: React.FC<P> = ({ size, style }) => (
  <Tile size={size} bg="#0B0B0B" style={style}>
    <svg viewBox="0 0 24 24" width={size * 0.6}>
      <path d="M13 3h3c.2 2 1.6 3.6 3.6 3.8v3c-1.4 0-2.6-.4-3.6-1.1V15a5.5 5.5 0 1 1-5.5-5.5v3.1A2.5 2.5 0 1 0 13 15V3z" fill="#25F4EE" transform="translate(-0.8 -0.6)" />
      <path d="M13 3h3c.2 2 1.6 3.6 3.6 3.8v3c-1.4 0-2.6-.4-3.6-1.1V15a5.5 5.5 0 1 1-5.5-5.5v3.1A2.5 2.5 0 1 0 13 15V3z" fill="#FE2C55" transform="translate(0.8 0.6)" />
      <path d="M13 3h3c.2 2 1.6 3.6 3.6 3.8v3c-1.4 0-2.6-.4-3.6-1.1V15a5.5 5.5 0 1 1-5.5-5.5v3.1A2.5 2.5 0 1 0 13 15V3z" fill="#fff" />
    </svg>
  </Tile>
);

export const MetaIcon: React.FC<P> = ({ size, style }) => (
  <Tile size={size} bg="#fff" style={style}>
    <svg viewBox="0 0 48 24" width={size * 0.66}>
      <path
        d="M6 18c-2.5 0-4-2.2-4-5.5C2 7.6 4.6 4 8 4c2.6 0 4.6 2 7.6 6.8l2.6 4.2c1.6 2.6 2.8 3.2 4 3.2 1.8 0 2.8-1.6 2.8-4.4 0-3.8-1.8-6.8-4.4-6.8-1.6 0-3 1-4.6 3.2"
        fill="none"
        stroke="#0866FF"
        strokeWidth={3.2}
        strokeLinecap="round"
        transform="translate(10 1)"
      />
      <path d="M16 6.8C14 5 12.4 4 10.6 4 7.8 4 5.6 7.6 5.6 12c0 3.4 1.4 6 3.8 6 1.8 0 3-1 5-4.4" fill="none" stroke="#0866FF" strokeWidth={3.2} strokeLinecap="round" />
    </svg>
  </Tile>
);

export const YouTubeIcon: React.FC<P> = ({ size, style }) => (
  <Tile size={size} bg="#fff" style={style}>
    <svg viewBox="0 0 28 20" width={size * 0.5}>
      <rect x={0} y={0} width={28} height={20} rx={5} fill="#FF0000" />
      <path d="M11 5.5v9l8-4.5z" fill="#fff" />
    </svg>
  </Tile>
);

export const RedditIcon: React.FC<P> = ({ size, style }) => (
  <Tile size={size} bg="#FF4500" style={style}>
    <svg viewBox="0 0 24 24" width={size * 0.7}>
      <ellipse cx={12} cy={14} rx={8} ry={5.6} fill="#fff" />
      <circle cx={5} cy={11} r={2} fill="#fff" />
      <circle cx={19} cy={11} r={2} fill="#fff" />
      <circle cx={16.5} cy={4.5} r={1.6} fill="#fff" />
      <path d="M12 8.5 13 4l3.4.6" fill="none" stroke="#fff" strokeWidth={1.2} />
      <circle cx={9} cy={13.2} r={1.3} fill="#FF4500" />
      <circle cx={15} cy={13.2} r={1.3} fill="#FF4500" />
      <path d="M9 16.2c1.8 1.2 4.2 1.2 6 0" fill="none" stroke="#FF4500" strokeWidth={1} strokeLinecap="round" />
    </svg>
  </Tile>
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

export const ArrowUp: React.FC<{ size: number; color?: string }> = ({ size, color = "#fff" }) => (
  <svg viewBox="0 0 24 24" width={size} height={size}>
    <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

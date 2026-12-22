import React from "react";
import MT from "../track/mascot.json";
import { MascotHead } from "./Mascot";

type Seg = { k0: number; flip: boolean; v: number[][] };
const SEGS = (MT as { segs: Seg[] }).segs;

/** Posição do mascote no original: [x, y, tamanho, rotação, largura relativa], interpolada entre quadros medidos. */
export const mascotAt = (t: number) => {
  const k = t * 30;
  const s = SEGS.find((q) => k >= q.k0 - 0.75 && k < q.k0 + q.v.length - 0.25);
  if (!s) return null;
  const p = Math.min(s.v.length - 1, Math.max(0, k - s.k0));
  const i = Math.min(s.v.length - 2, Math.floor(p));
  const u = p - i;
  const [x, y, size, rot, wide = 1] = s.v[i].map((a, j) => a + (s.v[i + 1][j] - a) * u);
  return { x, y, size, rot, wide, flip: s.flip };
};

/** Cabeça do mascote seguindo o rastreamento quadro a quadro do original (scripts/tracking/mascot.py). */
export const MascotTracked: React.FC<{ t: number; shadow?: boolean; yaw?: number; style?: React.CSSProperties }> = ({ t, shadow = true, yaw = 1, style }) => {
  const m = mascotAt(t);
  if (!m) return null;
  return (
    <div style={{ position: "absolute", left: m.x - m.size / 2, top: m.y - m.size / 2, transform: `rotate(${m.rot}deg) scaleX(${(m.flip ? -yaw : yaw) * m.wide})`, ...style }}>
      <MascotHead size={m.size} shadow={shadow} />
    </div>
  );
};

import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { Checker, Fill } from "../components/Background";
import { MascotHead } from "../components/Mascot";
import { C, PLEX, SOURCE_SERIF } from "../theme";
import { kf } from "../util";
import { useT } from "./common";
import { toCss, Track, Tracked } from "../components/Tracked";
import SHEET_TRACK from "../track/sheet.json";
import GRIDCLIPS from "../track/gridclips.json";
import RING3D from "../track/carousel.json";
import FACES3D from "../track/faces3d.json";
import { cameraAt } from "../components/CameraTrack";
import { mascotAt, MascotTracked } from "../components/MascotTrack";

export const GRID: [number, number] = [78.2, 85.85];
export const CELEBRATE: [number, number] = [85.15, 87.6];
export const FACES: [number, number] = [87.3, 91.25];
export const CAROUSEL: [number, number] = [90.53, 96.4667];

/**
 * 1:18 — antes: 10 anúncios por semana; com Parker: 100.
 * No original os cards ficam parados num mundo 2D e só a câmera recua. Unidade do mundo: um
 * quadrado do fundo. Medido por contorno: colunas a cada 2,505, linhas a cada 4,246, card
 * 2,04 × 3,6 (constantes até a segunda casa de 78,2 a 85,6 s).
 */
const colX = (c: number) => -6.02 + 2.505 * c;
const rowY = (r: number) => -2.29 + 4.246 * r;
const GRID_T0: Record<string, number> = {};
[78.2, 79.33, 79.8, 80.3, 80.5, 80.52, 80.6, 80.68, 80.76, 80.84].forEach((v, i) => (GRID_T0[`${i % 5}_${Math.floor(i / 5)}`] = v));
[82.2, 82.35, 82.53, 82.7].forEach((v, i) => (GRID_T0[`${5 + i}_0`] = v));
[82.5, 82.6, 82.75, 82.88].forEach((v, i) => (GRID_T0[`${5 + i}_1`] = v));
[82.95, 83.62, 83.82, 84.2, 84.4].forEach((v, r) => {
  for (let c = 0; c < 9; c++) GRID_T0[`${c}_${r + 2}`] = v + [0.075, 0.065, 0.045, 0.04, 0.04][r] * c;
});

const CLIPS = GRIDCLIPS as Record<string, number[]>;
const gridClip = (key: string, t: number) => {
  const ks = CLIPS[key];
  if (!ks) return undefined;
  const k = t * 30;
  let best = ks[0];
  for (const q of ks) if (q <= k + 0.5) best = q;
  return staticFile(`media/gridclips/${key}/${best}.jpg`);
};

/** Abertura (0–1) dos furos da estante: fecha em cascata, linha a linha. */
const holeOpen = (u: number) => kf(u, [0, 0.06, 0.12, 0.2, 0.27, 0.34, 0.47, 0.55], [1, 0.96, 0.86, 0.65, 0.5, 0.38, 0.08, 0], (n) => n);
const HOLE = 2.593;

/** Painel roxo com furos trapezoidais numa malha quadrada que encolhem até sumir. */
const Rack: React.FC<{ x: number; y: number; w: number; h: number; ox: number; oy: number; t: number; t0: number; u: number; grad: string; round: string }> = ({ x, y, w, h, ox, oy, t, t0, u, grad, round }) => {
  if (t < t0) return null;
  const holes: string[] = [];
  for (let r = 0; (r + oy - 0.5) * HOLE < h; r++) {
    const o = holeOpen(t - t0 - 0.07 * r);
    if (o <= 0.004) continue;
    for (let c = 0; (c + ox - 0.5) * HOLE < w; c++) {
      const cx = (c + ox) * HOLE;
      const cy = (r + oy) * HOLE;
      const hh = (o * HOLE) / 2;
      const top = hh * (o > 0.95 ? 0.95 : 0.83);
      holes.push(`M${cx - top} ${cy - hh}L${cx + top} ${cy - hh}L${cx + hh} ${cy + hh}L${cx - hh} ${cy + hh}Z`);
    }
  }
  const id = `rk${Math.round(t0 * 100)}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w * u} height={h * u} style={{ position: "absolute", left: x, top: y, borderRadius: round, overflow: "hidden" }}>
      <defs>
        <mask id={id}>
          <rect width={w} height={h} fill="#fff" />
          <path d={holes.join("")} fill="#000" />
        </mask>
      </defs>
      <foreignObject width={w} height={h} mask={`url(#${id})`}>
        <div style={{ width: "100%", height: "100%", background: grad }} />
      </foreignObject>
    </svg>
  );
};

/** Rastro creme atrás do mascote quando ele cruza a tela (82,6–82,95 s). */
const Trail: React.FC<{ t: number }> = ({ t }) => {
  const o = kf(t, [82.5, 82.66, 82.88, 83.0], [0, 1, 0.8, 0]);
  if (o <= 0) return null;
  return (
    <div style={{ position: "absolute", inset: 0, opacity: o * 0.95, filter: "blur(14px)" }}>
      {Array.from({ length: 9 }).map((_, i) => {
        const m = mascotAt(t - (i * 0.1) / 8);
        if (!m) return null;
        const d = m.size * (0.86 - 0.02 * i);
        return <div key={i} style={{ position: "absolute", left: m.x - d * 0.46, top: m.y - d * 0.4, width: d * 0.86, height: d * 0.9, borderRadius: "46%", background: "#FBF4DE", opacity: 0.9 - i * 0.07 }} />;
      })}
    </div>
  );
};

export const Grid: React.FC = () => {
  const t = useT(GRID[0]);
  const { cell: u, x: X, y: Y } = cameraAt("grid", t);
  const wx = (v: number) => X + v * u;
  const wy = (v: number) => Y + v * u;
  const light = kf(t, [82.7, 83.0, 83.5], [1, 0.4, 0], (n) => n);
  const zoomed = kf(t, [80.3, 80.6], [0, 1]);
  return (
    <AbsoluteFill>
      {/* medido: a casa (0,0) do cruzamento rastreado é a clara */}
      <Checker a="rgb(244,220,46)" b={C.yellow} cell={u} x={X} y={Y} />
      <AbsoluteFill style={{ background: "radial-gradient(circle 900px at 12% -6%, rgba(255,250,120,0.55), rgba(255,250,120,0) 70%)", opacity: kf(t, [82.0, 82.4, 83.2, 83.9], [0, 1, 0.8, 0]) }} />
      <Rack x={wx(5.27)} y={wy(-4.52)} w={10.53} h={8.62} ox={0.56} oy={0.75} t={t} t0={82.5} u={u} round={`${0.35 * u}px ${0.35 * u}px 0 0`} grad={`linear-gradient(180deg, rgb(${118 + 12 * light},${104 + 10 * light},${182 + 14 * light}), rgb(110,97,172))`} />
      <Rack x={wx(-7.54)} y={wy(4.09)} w={23.34} h={26} ox={0.5} oy={0.11} t={t} t0={82.63} u={u} round={`${0.35 * u}px 0 0 0`} grad={`linear-gradient(180deg, rgb(${106 + 14 * light},${93 + 13 * light},${168 + 20 * light}) 0%, rgb(83,72,137) 62%, rgb(80,69,134) 100%)`} />
      <div style={{ position: "absolute", left: wx(5.55), top: wy(-4.8) - 0.844 * u * 1.36, fontFamily: PLEX, fontWeight: 700, fontSize: (0.844 * u) / 0.698, lineHeight: 1, color: "#fff", whiteSpace: "pre", letterSpacing: "0.02em" }}>
        {[..."WITH PARKER"].map((ch, i) => (
          <span key={i} style={{ opacity: kf(t, [83.42 + i * 0.03, 83.56 + i * 0.03], [0, 1]) }}>{ch}</span>
        ))}
      </div>
      {Object.entries(GRID_T0).map(([key, t0]) => {
        const d = t - t0;
        if (d <= 0) return null;
        const [c, r] = key.split("_").map(Number);
        let x = colX(c);
        let y = rowY(r);
        let rot = 0;
        if (key === "0_0") {
          // o primeiro card nasce no centro e desliza para a esquerda (medido)
          const K = [78.7, 78.8, 78.9, 79.0, 79.1, 79.2, 79.3, 79.4, 79.5, 79.6, 79.7, 80.2, 80.4, 80.5, 80.6];
          x = kf(t, K, [-3.54, -3.57, -3.61, -3.71, -4.01, -4.98, -5.48, -5.69, -5.77, -5.81, -5.82, -5.84, -5.88, -5.95, -6.02]);
          rot = kf(t, [78.85, 79.0, 79.1, 79.2, 79.3, 79.4, 79.5, 79.6, 79.9], [0, 1.6, 4.3, 5, 3.6, 0.3, -0.9, -0.9, 0]);
        } else if (key === "2_0") x = kf(t, [80.0, 80.4, 80.6], [-1.21, -1.18, -1.03]);
        // entra subindo com desaceleração exponencial (constante de tempo medida: 0,14 s)
        y += 0.62 * Math.exp(-d / 0.14);
        const w = 2.04 * u;
        const h = 3.6 * u;
        const px = wx(x);
        const py = wy(y);
        if (px + w / 2 < 0 || px - w / 2 > 1920 || py - h / 2 > 1080) return null;
        const src = gridClip(key, t);
        if (!src) return null;
        return (
          <div key={key} style={{ position: "absolute", left: px - w / 2, top: py - h / 2, width: w, height: h, borderRadius: (0.12 - 0.02 * zoomed) * u, overflow: "hidden", opacity: Math.min(1, d / 0.22), transform: rot ? `rotate(${rot}deg)` : undefined, boxShadow: `0 ${0.03 * u}px ${0.12 * u}px rgba(90,70,0,0.28)` }}>
            <Img src={src} style={{ position: "absolute", left: "-1%", top: "-1%", width: "102%", height: "102%" }} />
          </div>
        );
      })}
      {/* selo do mascote no canto da estante */}
      <div style={{ position: "absolute", left: wx(15.66), top: wy(-4.78), width: 0, height: 0 }}>
        <div style={{ position: "absolute", left: -1.31 * u, top: -1.31 * u, width: 2.62 * u, height: 2.62 * u, borderRadius: "50%", background: "rgb(122,107,186)", transform: `scale(${kf(t, [82.9, 82.98, 83.12], [0, 0.22, 1], (n) => n)})` }} />
      </div>
      <Trail t={t} />
      {t < 85.15 && <MascotTracked t={t} />}
      {t >= 85.15 && (
        <div style={{ position: "absolute", left: 1452 - 38, top: 74 - 38, transform: "rotate(-18.5deg)" }}>
          <MascotHead size={76} shadow={false} />
        </div>
      )}
    </AbsoluteFill>
  );
};

/**
 * 1:25–1:31 — "To celebrate The Launch" e os rostos são UMA composição 3D no original:
 * tudo fica parado no espaço e a câmera recua. O tamanho na tela é s = 1/(a + d(t)) (`a` é a
 * profundidade de cada camada, `d` a posição da câmera por quadro) e a posição é C + p·s.
 * Resolvido por ajuste sobre 955 medições, com erro mediano de 0,14 px.
 */
const CAM3 = FACES3D as { k0: number; c: number[]; d: number[]; faces: { a: number; p: number[]; s0: number }[] };
const camD = (t: number) => {
  const p = Math.min(CAM3.d.length - 1, Math.max(0, t * 30 - CAM3.k0));
  const i = Math.min(CAM3.d.length - 2, Math.floor(p));
  return CAM3.d[i] + (CAM3.d[i + 1] - CAM3.d[i]) * (p - i);
};
const sizeAt = (a: number, t: number) => (a + camD(t) > 1 ? 1000 / (a + camD(t)) : 0);
// lente: o círculo de confusão medido é 6·|1 − s/170| px (o foco está nas fotos de 170 px)
const coc = (s: number) => 6 * Math.abs(1 - s / 170);
const A_TITLE = 13.89;
const A_NUMBER = 5.8;
const A_BG = 55.6;
const TITLE_REF = 1000 / (A_TITLE - 8.49);
const LILAC = "rgb(141,129,199)";

const LaunchBg: React.FC<{ t: number; style?: React.CSSProperties }> = ({ t, style }) => {
  const cell = (98.7 * A_BG) / (A_BG + camD(t));
  return <Checker a={C.purple} b={LILAC} cell={cell} x={CAM3.c[0]} y={CAM3.c[1] - cell / 2} fade={563} style={style} />;
};

/** "The Launch": itálico amarelo com contorno, filete branco à esquerda e extrusão. */
const LaunchWord: React.FC<{ letter: (i: number) => React.CSSProperties }> = ({ letter }) => {
  const size = 130;
  const dark = "#3A0F2B";
  return (
    <div style={{ ...SOURCE_SERIF, fontStyle: "italic", fontWeight: 700, fontSize: size, lineHeight: 1, display: "flex", whiteSpace: "pre" }}>
      {[..."The Launch"].map((ch, i) => (
        <span key={i} style={{ position: "relative", display: "inline-block", ...letter(i) }}>
          <span style={{ color: dark, WebkitTextStroke: `11px ${dark}`, paintOrder: "stroke fill", textShadow: Array.from({ length: 8 }, (_, q) => `${(q + 1) * 0.9}px ${q + 1}px 0 ${dark}`).join(",") }}>{ch}</span>
          <span style={{ position: "absolute", left: -1, top: 0, color: "#FFFBE8" }}>{ch}</span>
          <span style={{ position: "absolute", left: 3, top: 1, color: "#E9C31F" }}>{ch}</span>
        </span>
      ))}
    </div>
  );
};

/** Título na câmera 3D. */
const LaunchTitle: React.FC<{ t: number }> = ({ t }) => {
  const k = sizeAt(A_TITLE, t) / TITLE_REF;
  const words = ["To ", "celebrate"];
  return (
    <AbsoluteFill style={{ transformOrigin: `${CAM3.c[0]}px ${CAM3.c[1]}px`, transform: `scale(${k})` }}>
      <div style={{ position: "absolute", top: 538, left: 0, width: 2 * CAM3.c[0], textAlign: "center", whiteSpace: "pre", ...SOURCE_SERIF, fontWeight: 600, fontSize: 78, lineHeight: 1, color: "#F9F5FF" }}>
        {words.map((w, i) => (
          <span key={i} style={{ opacity: kf(t, [85.78 + i * 0.16, 86.0 + i * 0.16], [0, 1]) }}>{w}</span>
        ))}
      </div>
      <div style={{ position: "absolute", top: 646, left: 0, width: 2 * CAM3.c[0], display: "flex", justifyContent: "center" }}>
        <LaunchWord
          letter={(i) => {
            const u = t - (85.8 + i * 0.062);
            if (u <= 0) return { opacity: 0 };
            // mola amortecida: a letra sobe girando, passa do ponto e assenta
            const w = Math.exp(-7 * u) * Math.cos(11 * u);
            return { opacity: Math.min(1, u / 0.05), transform: `translateY(${w * 62}px) rotate(${w * 48}deg) scale(${1 - 0.35 * Math.exp(-14 * u)})` };
          }}
        />
      </div>
    </AbsoluteFill>
  );
};

/** 1:25 — "To celebrate The Launch". */
export const Celebrate: React.FC = () => {
  const t = useT(CELEBRATE[0]);
  return (
    <AbsoluteFill>
      <LaunchBg t={t} style={{ opacity: kf(t, [85.33, 85.45, 85.55, 85.63, 85.72], [0, 0.28, 0.55, 0.8, 1], (n) => n) }} />
      <LaunchTitle t={t} />
      <MascotTracked t={t} />
    </AbsoluteFill>
  );
};

/** 1:27 — fotos no espaço 3D e contador até 100. */
export const Faces: React.FC = () => {
  const t = useT(FACES[0]);
  // contagem lida quadro a quadro
  const n = Math.round(kf(Math.round(t * 30) / 30, [87.4, 87.467, 87.533, 87.6, 87.7, 88.1, 88.5, 89.0], [44, 48, 50, 52, 56, 74, 90, 100], (q) => q));
  const flash = kf(t, [90.53, 90.67, 90.83, 91.0, 91.2], [0, 0.18, 0.52, 0.78, 0.95], (q) => q);
  const sNum = sizeAt(A_NUMBER, t);
  const titleOut = kf(t, [87.03, 87.3, 87.7, 88.15], [0, 0.32, 0.82, 1], (q) => q);
  const mk = sizeAt(A_TITLE, t) / TITLE_REF;
  const card = (fc: (typeof CAM3.faces)[number], i: number) => {
    const s = sizeAt(fc.a, t);
    const x = CAM3.c[0] + fc.p[0] * s;
    const y = CAM3.c[1] + fc.p[1] * s;
    if (s <= 0 || s > 1100 || x < -s || x > 1920 + s || y < -s || y > 1080 + s) return null;
    // o recorte já traz o desfoque do quadro de onde saiu; só completa a diferença
    const own = coc(fc.s0) * (s / fc.s0) * 0.8;
    const blur = Math.sqrt(Math.max(0, coc(s) ** 2 - own ** 2));
    const rim = 0.03 * s;
    return (
      <div key={i} style={{ position: "absolute", left: x - s / 2 - rim, top: y - s / 2 - rim, width: s + 2 * rim, height: s + 2 * rim, borderRadius: s * 0.27, background: "rgba(205,190,255,0.36)", filter: blur > 0.3 ? `blur(${blur}px)` : undefined }}>
        <div style={{ position: "absolute", inset: rim, borderRadius: s * 0.235, overflow: "hidden" }}>
          <Img src={staticFile(`media/faces3d/p${String(i).padStart(2, "0")}.jpg`)} style={{ position: "absolute", left: "-1.5%", top: "-1.5%", width: "103%", height: "103%" }} />
        </div>
      </div>
    );
  };
  // de trás para a frente: a maior profundidade primeiro
  const order = CAM3.faces.map((fc, i) => ({ fc, i })).sort((p, q) => q.fc.a - p.fc.a);
  return (
    <AbsoluteFill>
      <LaunchBg t={t} />
      {titleOut < 1 && (
        <AbsoluteFill style={{ opacity: 1 - titleOut, filter: `blur(${titleOut * 9}px)` }}>
          <LaunchTitle t={t} />
          <div style={{ position: "absolute", left: CAM3.c[0] + 1.5 * mk - 163 * mk, top: CAM3.c[1] - 209 * mk - 163 * mk, transform: "rotate(-9.6deg)" }}>
            <MascotHead size={326 * mk} />
          </div>
        </AbsoluteFill>
      )}
      {order.filter(({ fc }) => fc.a >= A_NUMBER).map(({ fc, i }) => card(fc, i))}
      {t >= 87.42 && sNum > 0 && (
        <div style={{ position: "absolute", left: CAM3.c[0] + 0.03 * sNum - 1500, width: 3000, top: CAM3.c[1] - 0.885 * sNum, textAlign: "center", ...SOURCE_SERIF, fontWeight: 400, fontSize: 1.78 * sNum, lineHeight: 1, color: "#fff", filter: coc(sNum) > 0.4 ? `blur(${coc(sNum)}px)` : undefined }}>{n}</div>
      )}
      {order.filter(({ fc }) => fc.a < A_NUMBER).map(({ fc, i }) => card(fc, i))}
      <AbsoluteFill style={{ background: "#FFFBF2", opacity: flash }} />
    </AbsoluteFill>
  );
};

/** Homografia que leva um quadrado de lado S aos quatro cantos medidos (sup-esq, sup-dir, inf-dir, inf-esq). */
const quadMatrix = (S: number, q: number[]) => {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1) return null;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return toCss([(x1 - x0 + g * x1) / S, (x3 - x0 + h * x3) / S, x0, (y1 - y0 + g * y1) / S, (y3 - y0 + h * y3) / S, y0, g / S, h / S, 1]);
};

type RingCard = [string, number, number, number, ...number[]];
const RING = RING3D as unknown as { k0: number; f: RingCard[][] };

/**
 * 1:30 — anel 3D de retratos em planos radiais (como um fichário giratório), que se desfaz e revela
 * a planilha. Câmera, giro e atraso de guinada foram ajustados às bordas dos cards no original; os
 * cinco retratos que sobram seguem homografias rastreadas (scripts/tracking/ring*.py).
 */
export const Carousel: React.FC = () => {
  const t = useT(CAROUSEL[0]);
  const p = Math.min(RING.f.length - 1, Math.max(0, t * 30 - RING.k0));
  const i0 = Math.floor(p);
  const A = RING.f[i0];
  const B = RING.f[Math.min(RING.f.length - 1, i0 + 1)];
  const cards = t * 30 - RING.k0 > RING.f.length ? [] : A;
  // a planilha chega desfocada por baixo e volta a desfocar quando a câmera recua
  const sheetBlur = kf(t, [93.45, 93.8, 94.0, 94.5, 94.67, 94.8, 95.0, 95.4], [14, 5, 0, 0, 3, 4, 1.4, 0], (n) => n);
  const fill = kf(t, [94.93, 95.9], [560, 1300], (n) => n);
  return (
    <AbsoluteFill>
      <Fill color={C.cream} style={{ opacity: kf(t, [91.2, 91.25], [0, 1]) }} />
      {t > 93.45 && (
        <AbsoluteFill style={{ opacity: kf(t, [93.45, 93.8, 94.5, 94.67, 94.8, 95.0, 95.3], [0, 1, 1, 0.7, 0.5, 0.65, 1], (n) => n), filter: sheetBlur > 0.1 ? `blur(${sheetBlur}px)` : undefined }}>
          <Tracked track={SHEET_TRACK as Track} t={t}>
            <div style={{ position: "absolute", left: 457, top: 292, width: 1479, height: 1288, backgroundImage: `url(${staticFile("media/plates/sheet_empty.jpg")})`, backgroundSize: "2420px 1580px", backgroundPosition: "-457px -292px" }} />
            {t > 94.93 && (
              <div style={{ position: "absolute", left: 457, top: 292, width: 1479, height: 905, WebkitMaskImage: `linear-gradient(180deg, #000 ${fill - 292 - 90}px, transparent ${fill - 292}px)`, maskImage: `linear-gradient(180deg, #000 ${fill - 292 - 90}px, transparent ${fill - 292}px)`, backgroundImage: `url(${staticFile("media/plates/sheet.jpg")})`, backgroundSize: "2420px 1580px", backgroundPosition: "-457px -292px" }} />
            )}
          </Tracked>
        </AbsoluteFill>
      )}
      {cards.map(([name, bright, op, blur, ...q], i) => {
        // interpola com o mesmo card do quadro seguinte (os cards repetidos ficam no mais próximo)
        const n = B.filter((c) => c[0] === name).sort((a, b) => Math.abs(a[4] - q[0]) - Math.abs(b[4] - q[0]))[0];
        const far = !n || Math.abs((n[4] as number) - q[0]) > 260;
        const u = p - i0;
        const m = quadMatrix(400, far ? q : q.map((v, j) => v + ((n[4 + j] as number) - v) * u));
        if (!m || op <= 0) return null;
        return (
          <div key={i} style={{ position: "absolute", left: 0, top: 0, width: 400, height: 400, transformOrigin: "0 0", transform: m, borderRadius: 40, overflow: "hidden", opacity: op, filter: `brightness(${bright})${blur > 0.3 ? ` blur(${blur}px)` : ""}` }}>
            <Img src={staticFile(`media/ring/${name}.jpg`)} style={{ width: 400, height: 400, display: "block" }} />
          </div>
        );
      })}
    </AbsoluteFill>
  );
};


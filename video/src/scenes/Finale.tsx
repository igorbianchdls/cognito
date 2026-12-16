import React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { Checker, Fill } from "../components/Background";
import { MascotHead } from "../components/Mascot";
import { Media, PhoneCard } from "../components/Media";
import { Wordmark } from "../components/Wordmark";
import { C, INTER, SERIF, THIN_SERIF } from "../theme";
import { clamp, easeInOut, easeOut, kf, rng, pop } from "../util";
import { useT } from "./common";
import { Plate, Track, Tracked } from "../components/Tracked";
import SHEET_TRACK from "../track/sheet.json";

export const GRID: [number, number] = [78.2, 85.6];
export const CELEBRATE: [number, number] = [85.5, 87.6];
export const FACES: [number, number] = [87.3, 90.9];
export const CAROUSEL: [number, number] = [90.8, 96.45];

/**
 * 1:18 — antes: 10 anúncios por semana; com Parker: 100.
 * Geometria medida no original (scratchpad rects*.py): de 80,8 s em diante tudo é uma
 * grade única de 9 colunas (passo 1,22 w, linhas a 2,07 w) e a câmera só recua; antes
 * disso os 5 primeiros cards têm caminhos próprios.
 */
// câmera da grade: largura do card na tela e centro da coluna 0 / linha 0
const CAM_T = [80.8, 81.1, 81.5, 81.9, 82.3, 82.5, 82.7, 83.0, 83.3, 83.6, 84.0, 84.5, 85.0, 85.6];
const CAM_W = [277, 262, 257, 248, 220, 182, 149.5, 126, 110, 98, 92, 87, 86, 85];
const CAM_X = [325, 323, 327, 336, 346, 349, 360, 396, 445, 483, 514, 534, 542, 546];
const CAM_Y = [291, 275, 274, 275, 275, 280, 276, 256, 219, 207, 188, 186, 187, 187];
const PX = 1.22;
const PY = 2.07;
const cam = (t: number) => ({ w: kf(t, CAM_T, CAM_W, easeInOut), x: kf(t, CAM_T, CAM_X, easeInOut), y: kf(t, CAM_T, CAM_Y, easeInOut) });
const cell = (t: number, c: number, r: number) => {
  const k = cam(t);
  return { x: k.x + c * PX * k.w, y: k.y + r * PY * k.w, w: k.w };
};
// caminhos medidos dos cards grandes (centro x, centro y, largura), até entrarem na grade
const BIG: { t: number[]; x: number[]; y: number[]; w: number[] }[] = [
  { t: [78.2, 78.4, 78.6, 79.0, 79.3, 79.6, 79.9, 80.2, 80.5], x: [980, 988, 992, 949, 498, 419, 417, 412, 348], y: [700, 560, 544, 525, 549, 555, 553, 530, 365], w: [500, 520, 520, 538, 564, 526, 511, 488, 343] },
  { t: [79.15, 79.35, 79.6, 79.9, 80.2, 80.5], x: [1750, 1250, 997, 994, 966, 759], y: [600, 580, 564, 536, 530, 365], w: [520, 530, 514, 509, 488, 342] },
  { t: [79.75, 79.95, 80.2, 80.5], x: [1950, 1650, 1520, 1163], y: [580, 570, 560, 367], w: [500, 500, 488, 342] },
  { t: [80.35, 80.5], x: [1850, 1606], y: [420, 384], w: [343, 343] },
  { t: [80.62, 80.8], x: [1900, 1690], y: [300, 294], w: [276, 276] },
];
// mascote: entra à esquerda, atravessa a grade e vira o selo da estante (medido)
const M_T = [81.9, 82.3, 82.5, 82.7, 82.9, 83.1, 83.3, 83.6, 84.0];
const M_X = [274, 274, 300, 520, 1440, 1560, 1540, 1500, 1460];
const M_Y = [765, 765, 740, 760, 420, 160, 160, 100, 62];
const M_S = [364, 364, 330, 310, 330, 250, 210, 180, 92];

// passagem do mascote do Grid para o Celebrate (o Celebrate continua do último ponto)
const HANDOFF_T = [85.15, 85.3, 85.4, 85.5];
const HANDOFF_X = [2150, 1900, 1500, 1300];
const HANDOFF_Y = [900, 820, 810, 760];

const GridCard: React.FC<{ x: number; y: number; w: number; op: number; src?: string; clip?: string; rot?: number; blur?: number }> = ({ x, y, w, op, src, clip, rot = 0, blur = 0 }) => (
  <PhoneCard w={w} h={w * 1.77} seed={0} src={src} clip={clip} clipStart={Math.round((80.8 - GRID[0]) * 30)} radius={w * 0.06} style={{ left: x - w / 2, top: y - (w * 1.77) / 2, opacity: op, transform: rot ? `rotate(${rot}deg)` : undefined, filter: blur > 0.2 ? `blur(${blur}px)` : undefined }} />
);

export const Grid: React.FC = () => {
  const t = useT(GRID[0]);
  const k = cam(t);
  // estante roxa: sobe de baixo entre 82,4 e 82,95 s
  // a estante de cima entra pela direita; a de baixo sobe depois (medido)
  const rackTop = kf(t, [82.35, 82.75], [0, 1], easeOut);
  const rack = kf(t, [82.75, 83.15], [0, 1], easeOut);
  const head = kf(t, [83.45, 83.9], [0, 1], easeOut);
  const pad = 0.4 * k.w;
  const half = k.w / 2;
  const hh = (k.w * 1.77) / 2;
  const c0 = cell(t, 0, 0);
  const c5 = cell(t, 5, 0);
  const c8 = cell(t, 8, 1);
  const r2 = cell(t, 0, 2);
  const rackDy = (1 - rack) * 1100;
  const rackDx = (1 - rackTop) * 1300;
  // cards da estante: 8 no canto superior direito + linhas 2..6 inteiras
  const cells: [number, number][] = [...Array.from({ length: 8 }, (_, i) => [5 + (i % 4), Math.floor(i / 4)] as [number, number]), ...Array.from({ length: 45 }, (_, i) => [i % 9, 2 + Math.floor(i / 9)] as [number, number])];
  const ms = kf(t, M_T, M_S, easeInOut);
  return (
    <AbsoluteFill>
      <Checker a={C.yellow} b={C.yellowDark} cell={70} />
      {/* estante: parte de cima à direita + parte de baixo inteira */}
      <div style={{ position: "absolute", left: c5.x - half - 0.1 * k.w + rackDx, top: c0.y - hh - 0.6 * k.w, width: c8.x - c5.x + k.w + 0.1 * k.w + pad, height: c8.y - c0.y + 2 * hh + 0.6 * k.w, background: "#7B6BC4", borderRadius: 0.2 * k.w, opacity: rackTop > 0 ? 1 : 0 }} />
      <div style={{ position: "absolute", left: c0.x - half - pad, top: r2.y - hh - 0.15 * k.w + rackDy, width: c8.x - c0.x + k.w + 2 * pad, height: 1400, background: "#7B6BC4", borderRadius: 0.2 * k.w, opacity: rack > 0 ? 1 : 0 }} />
      <div style={{ position: "absolute", left: c5.x - half, top: c0.y - 1.47 * k.w - 0.37 * k.w - (1 - head) * 40, fontFamily: INTER, fontWeight: 900, fontSize: 0.62 * k.w, lineHeight: 1, color: "#fff", letterSpacing: "0.02em", opacity: head }}>WITH PARKER</div>
      {cells.map(([c, r], i) => {
        const p = cell(t, c, r);
        const at = r < 2 ? 82.5 + (c - 5) * 0.07 + r * 0.12 : 83.05 + (r - 2) * 0.3 + c * 0.04;
        const a = kf(t, [at, at + 0.25], [0, 1], easeOut);
        const shown = r < 2 ? rackTop : rack;
        // furo quadrado na estante enquanto o card ainda não chegou
        const hole = 0.42 * k.w * (1 - a);
        return a <= 0 ? (shown > 0 ? <div key={`h${i}`} style={{ position: "absolute", left: p.x - hole / 2 + (r < 2 ? rackDx : 0), top: p.y - hole / 2 + (r < 2 ? 0 : rackDy), width: hole, height: hole, background: C.yellow }} /> : null) : <GridCard key={`p${i}`} x={p.x} y={p.y + (1 - a) * (r < 2 ? -0.3 : 0.3) * k.w} w={p.w * (0.85 + 0.15 * a)} op={a} src={`media/grid/p${String(i % 35).padStart(2, "0")}.jpg`} />;
      })}
      {/* os 10 cards "antes" */}
      {Array.from({ length: 10 }).map((_, i) => {
        const g = cell(t, i % 5, Math.floor(i / 5));
        let x = g.x;
        let y = g.y;
        let w = g.w;
        let op = 1;
        let blur = 0;
        const B = BIG[i];
        if (B && t < 80.8) {
          // segue o caminho medido e emenda na posição da grade em 80,8 s
          const g8 = cell(80.8, i % 5, 0);
          const T = [...B.t, 80.8];
          x = kf(t, T, [...B.x, g8.x], easeInOut);
          y = kf(t, T, [...B.y, g8.y], easeInOut);
          w = kf(t, T, [...B.w, g8.w], easeInOut);
          op = kf(t, [B.t[0], B.t[0] + 0.18], [0, 1]);
          blur = i === 0 ? kf(t, [78.2, 78.45], [12, 0]) : 0;
        } else if (!B) {
          // segunda linha sobe de baixo, coluna a coluna
          const a = kf(t, [80.62 + (i - 5) * 0.04, 80.95 + (i - 5) * 0.04], [0, 1], easeOut);
          y += (1 - a) * 320;
          op = a;
        }
        if (op <= 0) return null;
        const clip = i < 6 ? `grid${i}` : undefined;
        return <GridCard key={i} x={x} y={y} w={w} op={op} blur={blur} clip={clip} src={clip ? undefined : `media/grid/b${i}.jpg`} />;
      })}
      {/* selo do mascote na estante */}
      <div style={{ position: "absolute", left: 1452 - 0.6 * k.w, top: c0.y - 1.37 * k.w - 0.6 * k.w, width: 1.2 * k.w, height: 1.2 * k.w, borderRadius: "50%", background: "#7B6BC4", opacity: head }} />
      {t > 81.9 && t < 85.12 && (
        <div style={{ position: "absolute", left: kf(t, M_T, M_X, easeInOut) - ms / 2, top: kf(t, M_T, M_Y, easeInOut) - ms / 2, transform: `scale(${pop(t, 81.9, 0.45, 0.5)}) rotate(${kf(t, M_T, [-6, -4, 4, 8, 10, 6, 2, 0, 0], easeInOut)}deg)` }}>
          <MascotHead size={ms} shadow={t < 83.5} />
        </div>
      )}
      {/* o fundo amarelo vira roxo enquanto o mascote entra pela direita (medido no original) */}
      <AbsoluteFill style={{ background: C.purple, opacity: kf(t, [85.3, 85.6], [0, 0.55]) }} />
      {t > 85.12 && (
        <div style={{ position: "absolute", left: kf(t, HANDOFF_T, HANDOFF_X) - 200, top: kf(t, HANDOFF_T, HANDOFF_Y) - 200, transform: `rotate(${kf(t, HANDOFF_T, [12, 8, 2, -2])}deg)` }}>
          <MascotHead size={400} />
        </div>
      )}
    </AbsoluteFill>
  );
};

/** 1:25 — "To celebrate The Launch". */
export const Celebrate: React.FC = () => {
  const t = useT(CELEBRATE[0]);
  const m = kf(t, [85.5, 85.85], [0, 1], easeOut);
  // continua o caminho do mascote que vem do Grid: (1300,760) → centro → topo
  const MK = [85.5, 85.6, 85.87, 86.24, 87.0];
  const mxC = kf(t, MK, [HANDOFF_X[3], 1140, 1000, 960, 960], easeOut);
  const myC = kf(t, MK, [HANDOFF_Y[3], 720, 510, 330, 324], easeOut);
  const mSz = kf(t, MK, [400, 400, 330, 300, 300], easeOut);
  const bgIn = kf(t, [85.5, 85.6], [0.5, 1]);
  const toIn = kf(t, [85.6, 85.9], [0, 1], easeOut);
  const out = kf(t, [87.0, 87.6], [0, 1], easeInOut);
  return (
    <AbsoluteFill>
      <Checker style={{ opacity: bgIn }} />
      <AbsoluteFill style={{ filter: `blur(${out * 10}px)`, opacity: 1 - out * 0.8 }}>
        <div style={{ position: "absolute", left: mxC - mSz / 2, top: myC - mSz / 2, transform: `rotate(${kf(t, MK, [-2, -4, -6, 0, 0], easeOut)}deg)` }}>
          <MascotHead size={mSz} />
        </div>
        <div style={{ position: "absolute", top: 555 + (1 - toIn) * 30, width: 1920, textAlign: "center", fontFamily: SERIF, fontSize: 70, color: "#FBF4E3", opacity: toIn }}>To celebrate</div>
        <div style={{ position: "absolute", top: 650, width: 1920, display: "flex", justifyContent: "center" }}>
          <Wordmark
            text="The Launch"
            size={130}
            italic
            letterStyle={(i) => {
              const p = kf(t, [85.7 + i * 0.06, 86.15 + i * 0.06], [0, 1], easeOut);
              return { opacity: p, transform: `translateY(${(1 - p) * 70}px) rotate(${(1 - p) * (i % 2 ? 40 : -40)}deg) scale(${0.4 + 0.6 * p})` };
            }}
          />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** 1:27 — rostos voando em profundidade + contador até 100. */
export const Faces: React.FC = () => {
  const t = useT(FACES[0]);
  const r = rng(21);
  const faces = Array.from({ length: 42 }).map((_, i) => ({ x: r() * 2200 - 140, y: r() * 1240 - 80, z: r(), seed: 900 + i, delay: r() * 0.6 }));
  // contagem medida no original: 58 em 87,73 s, 74 em 88,1 s, 90 em 88,5 s, 100 em ~89,6 s
  const n = Math.round(kf(t, [87.45, 87.73, 88.1, 88.5, 89.0, 89.6], [0, 58, 74, 90, 97, 100], easeOut));
  // o número entra grande (~540 px de altura) e assenta em ~400 px
  const counterScale = kf(t, [87.4, 87.73, 88.1, 88.6], [1.5, 1.35, 1.05, 1.0], easeOut);
  const counterIn = kf(t, [87.4, 87.7], [0, 1], easeOut);
  const flash = kf(t, [90.5, 90.9], [0, 0.6], easeInOut);
  return (
    <AbsoluteFill>
      <Checker />
      {faces.map((fc, i) => {
        const p = kf(t, [87.3 + fc.delay * 0.7, 88.1 + fc.delay * 0.7], [0, 1], easeOut);
        const drift = (t - 87.3) * 0.08;
        // os rostos voam de dentro para fora, como se a câmera atravessasse o grupo
        const depth = (0.35 + fc.z * 0.9 + drift * fc.z) * (0.55 + 0.45 * p);
        const size = 200 * depth;
        const spreadOut = 0.3 + 0.5 * p + drift;
        const cx = 960 + (fc.x - 960) * spreadOut;
        const cy = 540 + (fc.y - 540) * spreadOut;
        const blur = Math.abs(depth - 0.8) * 5 + (1 - p) * 8;
        return (
          <div key={i} style={{ position: "absolute", left: cx - size / 2, top: cy - size / 2, width: size, height: size, borderRadius: size * 0.22, overflow: "hidden", opacity: p, filter: `blur(${blur}px)`, boxShadow: "0 6px 16px rgba(40,20,90,0.25)", zIndex: Math.round(depth * 10) }}>
            <Media seed={fc.seed} kind="face" />
          </div>
        );
      })}
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", zIndex: 50 }}>
        <div style={{ fontFamily: THIN_SERIF, fontSize: 506, color: "#fff", opacity: counterIn, transform: `scale(${counterScale})`, textShadow: "0 10px 30px rgba(40,20,90,0.25)", filter: `blur(${flash * 6}px)` }}>{n}</div>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: C.cream, opacity: flash, zIndex: 60 }} />
    </AbsoluteFill>
  );
};

/** 1:30 — carrossel 3D de retratos que se espalha e revela a planilha. */
export const Carousel: React.FC = () => {
  const t = useT(CAROUSEL[0]);
  const spin = (t - 90.8) * 55;
  const scatter = kf(t, [92.4, 92.95], [0, 1], easeInOut);
  const sheet = kf(t, [93.6, 94.0], [0, 1], easeOut);
  const cardsOut = kf(t, [94.5, 94.8], [0, 1], easeInOut);
  // o anel sobe de baixo enquanto os rostos somem (medido: centro em y 920 → 700 → 620 → 520)
  const ringY = kf(t, [90.8, 91.4, 91.8, 92.6], [920, 700, 620, 520], easeOut);
  const N = 14;
  const scatterPos = [
    // posições medidas no original em 93,4 s (dx, dy a partir do centro, largura)
    [-400, -272, 240],
    [0, -340, 390],
    [600, -260, 360],
    [-360, 160, 400],
    [100, 80, 500],
  ];
  return (
    <AbsoluteFill>
      <Fill color={C.cream} style={{ opacity: kf(t, [90.8, 91.15], [0.6, 1]) }} />
      {sheet > 0 && (
        // a planilha é o screenshot do original (placa) com a câmera rastreada a partir de 94,77 s;
        // antes disso ela sobe por trás dos retratos. As colunas se preenchem da esquerda para a direita.
        <AbsoluteFill style={{ transform: `translateY(${(1 - sheet) * 500}px)`, opacity: sheet }}>
          <Tracked track={SHEET_TRACK as Track} t={Math.max(t, 94.77)}>
            <Plate name="sheet" track={SHEET_TRACK as Track} />
            <div style={{ position: "absolute", left: kf(t, [94.8, 95.7], [605, 1950], easeInOut), top: 566, width: 1400, height: 1000, background: "#fefefe" }} />
          </Tracked>
        </AbsoluteFill>
      )}
      <AbsoluteFill style={{ perspective: 1600 }}>
        {Array.from({ length: N }).map((_, i) => {
          const a = (i / N) * 360 + spin;
          const rad = (a * Math.PI) / 180;
          const cx = 960 + Math.sin(rad) * 790;
          const cz = Math.cos(rad) * 500;
          const sp = scatterPos[i % 5];
          const visible = i < 5 ? 1 : 1 - scatter;
          const x = cx + ((960 + sp[0]) - cx) * scatter;
          const w = 230 + ((sp[2] ?? 230) - 230) * scatter;
          // no carrossel os retratos são altos (~1,75); espalhados viram quase quadrados
          const hr = 1.65 - 0.62 * scatter;
          const y = ringY + (540 + sp[1] - ringY) * scatter + cardsOut * (i % 2 ? 900 : -900);
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                left: x - w / 2,
                top: y - (w * hr) / 2,
                width: w,
                height: w * hr,
                borderRadius: 22,
                overflow: "hidden",
                transform: `translateZ(${cz * (1 - scatter)}px) rotateY(${a * (1 - scatter) + (i % 2 ? 6 : -6) * scatter}deg) rotateZ(${[-5, 3, 5, -8, -6][i % 5] * scatter}deg)`,
                opacity: visible * (1 - cardsOut),
                boxShadow: "0 14px 30px rgba(0,0,0,0.2)",
                zIndex: Math.round(cz + 1000),
              }}
            >
              <Media seed={950 + i} kind="face" />
            </div>
          );
        })}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};


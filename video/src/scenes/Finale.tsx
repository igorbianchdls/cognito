import React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { Checker, Fill } from "../components/Background";
import { MascotHead } from "../components/Mascot";
import { Media, PhoneCard } from "../components/Media";
import { Wordmark } from "../components/Wordmark";
import { C, INTER, SERIF, THIN_SERIF } from "../theme";
import { clamp, easeInOut, easeOut, kf, rng, pop } from "../util";
import { useT } from "./common";

export const GRID: [number, number] = [78.2, 85.6];
export const CELEBRATE: [number, number] = [85.5, 87.6];
export const FACES: [number, number] = [87.3, 90.9];
export const CAROUSEL: [number, number] = [90.8, 96.45];

const LABELS = ["Stitch incoming!", undefined, "Paw Licking and Ear Scratching? Change their diet now!", "Here are 3 reasons you need Creative Fabrica", undefined, "The best workout hack for busy moms!", undefined, "POV: You write on paper and it's searchable in seconds", undefined, undefined];

/** 1:18 — antes: 10 anúncios por semana; com Parker: 100. */
// passagem do mascote do Grid para o Celebrate (o Celebrate continua do último ponto)
const HANDOFF_T = [85.15, 85.3, 85.4, 85.5];
const HANDOFF_X = [2150, 1900, 1500, 1300];
const HANDOFF_Y = [900, 820, 810, 760];

export const Grid: React.FC = () => {
  const t = useT(GRID[0]);
  // Fase A: cards grandes entram (1, 2, 3)
  // medido no original: o 1º card fica sozinho no centro; o 2º entra em 79,15 s e o 3º em 79,75 s
  const BIG_AT = [78.2, 79.15, 79.75];
  const big = (i: number) => kf(t, [BIG_AT[i], BIG_AT[i] + 0.4], [0, 1], easeOut);
  const toGrid = kf(t, [80.3, 80.8], [0, 1], easeInOut);
  // Fase B: 10 cards em 2 linhas → câmera recua e a estante roxa enche com 100.
  const camOut = kf(t, [82.15, 83.45], [0, 1], easeInOut);
  const rack = kf(t, [82.3, 82.8], [0, 1], easeOut);
  const fill = kf(t, [82.6, 84.4], [0, 1]);
  const mascot = kf(t, [81.9, 82.2], [0, 1], easeOut);
  const exit = kf(t, [85.1, 85.6], [0, 1], easeInOut);

  // geometria da grade final de 10 (em px da tela, antes do zoom-out)
  const g = (i: number) => {
    const c = i % 5;
    const r = Math.floor(i / 5);
    return { x: 190 + c * 192, y: 380 + r * 342, w: 170 };
  };
  // posições dos 3 cards grandes já convertidas para o espaço da cena (zoom inicial 1.45)
  const bigPos = [
    { x: 191, y: 551, w: 331 },
    { x: 574, y: 551, w: 331 },
    { x: 946, y: 551, w: 331 },
  ];
  // a câmera acompanha os cards grandes conforme entram, depois assenta na grade
  const s0 = kf(t, [78.2, 79.6, 80.2, 80.8], [1.45, 1.45, 1.54, 1.45], easeInOut);
  const fx0 = kf(t, [78.2, 79.15, 79.56, 80.19, 80.8], [191, 191, 547, 564, 574], easeInOut);
  const s = s0 + (0.48 - s0) * camOut;
  const fx = fx0 + (960 - fx0) * camOut;
  const fy = 551 + (1122 - 551) * camOut;
  const r = rng(9);
  return (
    <AbsoluteFill>
      <Checker a={C.yellow} b={C.yellowDark} cell={70} />
      <div style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, transformOrigin: "0 0", transform: `translate(${960 - fx * s}px, ${540 - fy * s}px) scale(${s})` }}>
        {/* bloco "antes" destacado */}
        <div style={{ position: "absolute", left: 80, top: 190, width: 980, height: 700, borderRadius: 18, background: C.yellowDark, opacity: camOut }} />
        {/* estante roxa "with Parker": canto superior direito + faixa inferior inteira */}
        <div style={{ position: "absolute", left: 1060, top: 190 - (1 - rack) * 40, width: 780, height: 760, background: "#7B6BC4", borderRadius: 18, opacity: rack }} />
        <div style={{ position: "absolute", left: 80, top: 890 + (1 - rack) * 60, width: 1760, height: 1500, background: "#7B6BC4", borderRadius: 18, opacity: rack }} />
        <div style={{ position: "absolute", top: 60, left: 1160, fontFamily: INTER, fontWeight: 900, fontSize: 76, color: "#fff", letterSpacing: "0.02em", opacity: camOut }}>WITH PARKER</div>
        <div style={{ position: "absolute", top: 30, left: 1740, width: 170, height: 170, borderRadius: 85, background: "#7B6BC4", display: "flex", alignItems: "center", justifyContent: "center", opacity: camOut }}>
          <MascotHead size={140} shadow={false} />
        </div>
        {/* 90 cards extras enchendo a estante */}
        {Array.from({ length: 8 + 9 * 4 + 9 }).map((_, i) => {
          let cx: number;
          let cy: number;
          if (i < 8) {
            cx = 1150 + (i % 4) * 192;
            cy = 380 + Math.floor(i / 4) * 342;
          } else {
            const k = i - 8;
            cx = 190 + (k % 9) * 192;
            cy = 1064 + Math.floor(k / 9) * 342;
          }
          const appear = kf(fill, [i / 53, i / 53 + 0.1], [0, 1], easeOut);
          return <PhoneCard key={i} w={170} h={300} seed={700 + i} radius={8} label={r() > 0.75 ? "Did you know?" : undefined} style={{ left: cx - 85, top: cy - 150, opacity: appear, transform: `scale(${0.6 + 0.4 * appear})` }} />;
        })}
        {/* 10 cards "antes" */}
        {Array.from({ length: 10 }).map((_, i) => {
          const gp = g(i);
          const bp = bigPos[i] ?? gp;
          const appear = i < 3 ? big(i) : kf(t, [80.4 + (i - 3) * 0.08, 80.8 + (i - 3) * 0.08], [0, 1], easeOut);
          const x = bp.x + (gp.x - bp.x) * toGrid;
          const y = bp.y + (gp.y - bp.y) * toGrid;
          const w = bp.w + (gp.w - bp.w) * toGrid;
          const rot = i < 3 ? (1 - appear) * 8 + (1 - toGrid) * [0, -3, 2][i] : 0;
          return <PhoneCard key={i} w={w} h={w * 1.78} seed={600 + i} clip={i < 6 ? `grid${i}` : undefined} label={LABELS[i]} labelColor={i === 0 ? "#e0283c" : "#fff"} radius={w * 0.06} style={{ left: x - w / 2, top: y - (w * 1.78) / 2, opacity: kf(appear, [0, 0.3], [0, 1]), filter: `blur(${(1 - appear) * 10}px)`, transform: `rotate(${rot}deg)` }} />;
        })}
        <div style={{ position: "absolute", left: kf(t, [82.2, 82.8], [-16, 330], easeInOut), top: kf(t, [82.2, 82.8], [582, 560], easeInOut), opacity: mascot * (1 - camOut), transform: `scale(${pop(t, 81.9, 0.55, 0.5)}) rotate(${Math.sin(t * 4) * 5}deg)` }}>
          <MascotHead size={248} />
        </div>
      </div>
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
  const flash = kf(t, [90.3, 90.9], [0, 1], easeInOut);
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
  const scatter = kf(t, [92.6, 93.3], [0, 1], easeInOut);
  const sheet = kf(t, [93.3, 94.0], [0, 1], easeOut);
  const cardsOut = kf(t, [94.2, 94.8], [0, 1], easeInOut);
  const sheetFocus = kf(t, [94.6, 95.3], [0, 1], easeInOut);
  const N = 14;
  const scatterPos = [
    [-620, -330, 260],
    [-230, -380, 300],
    [330, -300, 260],
    [-460, 120, 400],
    [380, 110, 420],
  ];
  return (
    <AbsoluteFill>
      <Fill color={C.cream} />
      {sheet > 0 && (
        <div style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, transformOrigin: "50% 50%", transform: `translate(${(1 - sheetFocus) * -300}px, ${(1 - sheetFocus) * 380}px) scale(${1.15 - 0.15 * sheetFocus}) rotate(${(1 - sheetFocus) * -2}deg)`, opacity: sheet, filter: `blur(${(1 - sheetFocus) * 2}px)` }}>
          <Spreadsheet />
        </div>
      )}
      <AbsoluteFill style={{ perspective: 1600 }}>
        {Array.from({ length: N }).map((_, i) => {
          const a = (i / N) * 360 + spin;
          const rad = (a * Math.PI) / 180;
          const cx = 960 + Math.sin(rad) * 700;
          const cz = Math.cos(rad) * 500;
          const sp = scatterPos[i % 5];
          const visible = i < 5 ? 1 : 1 - scatter;
          const x = cx + ((960 + sp[0]) - cx) * scatter;
          const w = 300 + ((sp[2] ?? 300) - 300) * scatter;
          const y = 540 + sp[1] * scatter + cardsOut * (i % 2 ? 900 : -900);
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                left: x - w / 2,
                top: y - w * 0.6,
                width: w,
                height: w * 1.2,
                borderRadius: 22,
                overflow: "hidden",
                transform: `translateZ(${cz * (1 - scatter)}px) rotateY(${a * (1 - scatter) + (i % 2 ? 6 : -6) * scatter}deg)`,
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

const Spreadsheet: React.FC = () => {
  const cols = [160, 90, 170, 170, 520, 120, 260];
  const colColors = [null, null, null, null, "#4a7bd8", "#e0b53a", "#4a7bd8"];
  return (
    <div style={{ position: "absolute", left: 140, top: 60, width: 1640, height: 980, background: "#fff", borderRadius: 10, boxShadow: "0 20px 60px rgba(0,0,0,0.15)", fontFamily: INTER, overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 18px" }}>
        <div style={{ width: 24, height: 30, background: "#1fa463", borderRadius: 3 }} />
        <div style={{ fontSize: 18 }}>Untitled Google Sheet</div>
      </div>
      <div style={{ display: "flex", gap: 16, padding: "0 18px 10px 54px", fontSize: 13, color: "#444" }}>
        {["File", "Edit", "View", "Insert", "Format", "Data", "Tools", "Extensions", "Help"].map((x) => (
          <span key={x}>{x}</span>
        ))}
      </div>
      <div style={{ height: 36, background: "#eef2f8", margin: "0 12px", borderRadius: 18 }} />
      <div style={{ display: "flex", marginTop: 14, background: "#b7dfb2", height: 48 }}>
        {cols.map((w, i) => (
          <div key={i} style={{ width: w, borderRight: "1px solid #9cc797", padding: 6 }}>
            <div style={{ height: 6, width: "60%", background: "#5e8a59", borderRadius: 3 }} />
          </div>
        ))}
      </div>
      {Array.from({ length: 34 }).map((_, r) => (
        <div key={r} style={{ display: "flex", height: 25, borderBottom: "1px solid #eee" }}>
          {cols.map((w, i) => (
            <div key={i} style={{ width: w, borderRight: "1px solid #eee", display: "flex", alignItems: "center", padding: "0 6px" }}>
              <div style={{ height: 6, width: `${40 + ((r * 7 + i * 13) % 50)}%`, background: colColors[i] ?? "#9a9aa2", opacity: colColors[i] ? 0.8 : 0.6, borderRadius: 3 }} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
};

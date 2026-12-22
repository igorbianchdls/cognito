import React from "react";
import { Plate, PlatePart, Track, Tracked } from "../components/Tracked";
import BR0 from "../track/briefs_c0.json";
import BR1 from "../track/briefs_c1.json";
import BR2 from "../track/briefs_c2.json";
import BR3 from "../track/briefs_c3.json";
import BR4 from "../track/briefs_c4.json";
import INSP_A from "../track/insA.json";
import INSP_B from "../track/insB.json";
import { Cover } from "./Dashboard";
import { AbsoluteFill, Easing, Img, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { ParkerSidebar, Window } from "../components/AppUI";
import { PhoneCard } from "../components/Media";
import { INTER } from "../theme";
import { easeOut, kf } from "../util";
import { useT } from "./common";

export const BRIEFS: [number, number] = [55.98, 59.05];
export const INSPIRATION: [number, number] = [58.95, 62.05];

// colunas da parede de briefs em coordenadas da placa: x, e [topo, altura, início do fade, duração] de cada doc
const BRIEF_COLS: { track: Track; x: number; w: number; docs: [number, number, number, number][] }[] = [
  { track: BR0 as Track, x: 690, w: 470, docs: [[800, 336, 57.03, 0.3], [1140, 578, 56.96, 0.3], [1718, 1682, 57.26, 0.3]] },
  { track: BR1 as Track, x: 1172, w: 456, docs: [[800, 596, 56.93, 0.35], [1398, 578, 57.33, 0.35], [1976, 1424, 57.51, 0.3]] },
  { track: BR2 as Track, x: 1636, w: 456, docs: [[800, 350, 56.75, 0.35], [1730, 1670, 57.29, 0.35]] },
  { track: BR3 as Track, x: 2100, w: 456, docs: [[800, 384, 56.81, 0.3], [1186, 570, 57.01, 0.45], [1758, 1642, 56.71, 0.32]] },
  { track: BR4 as Track, x: 2560, w: 480, docs: [[800, 186, 57.01, 0.3], [986, 578, 57.03, 0.4], [1566, 1834, 57.23, 0.4]] },
];

/**
 * 0:56 — o brief "Ad 7 NEW" se escreve em close; a câmera recua e revela a parede de briefs.
 * Cada coluna tem o próprio rastreio: no original elas sobem em velocidades diferentes (paralaxe).
 */
export const Briefs: React.FC = () => {
  const t = useT(BRIEFS[0]);
  const out = kf(t, [58.72, 58.85, 58.95, 59.03], [0, 1.4, 3, 5], (n) => n);
  const wash = kf(t, [58.45, 58.8, 58.93, 59.05], [0, 0.3, 0.42, 0.5], (n) => n);
  const plate = staticFile("media/plates/briefs2.jpg");
  const write = kf(t, [56.02, 56.2, 56.35, 56.55], [30, 330, 640, 960], (n) => n);
  const hi = 1 - kf(t, [56.95, 57.15], [0, 1]);
  return (
    <AbsoluteFill>
      <Fill color="#fff" />
      <AbsoluteFill style={{ filter: out > 0.1 ? `blur(${out}px)` : undefined }}>
        {BRIEF_COLS.map((c, i) => (
          <Tracked key={i} track={c.track} t={t}>
            {c.docs.map(([y, h, t0, d]) => {
              const o = kf(t, [t0, t0 + d], [0, 1], (n) => n);
              if (o <= 0) return null;
              return <div key={y} style={{ position: "absolute", left: c.x, top: y, width: c.w, height: h, opacity: o, backgroundImage: `url(${plate})`, backgroundSize: "3720px 3400px", backgroundPosition: `${-c.x}px ${-y}px` }} />;
            })}
            {i === 2 && (
              <>
                <div style={{ position: "absolute", left: 1636, top: 1152, width: 456, height: 576, backgroundImage: `url(${plate})`, backgroundSize: "3720px 3400px", backgroundPosition: "-1636px -1152px", opacity: 1 - hi }} />
                {hi > 0 && (
                  <div style={{ position: "absolute", left: 1636, top: 1152, width: 464, height: 580, opacity: hi * kf(t, [55.98, 56.12], [0, 1]) }}>
                    <Img src={staticFile("media/plates/briefs_ad7.jpg")} style={{ position: "absolute", inset: 0, width: 464, height: 580 }} />
                    {/* o texto surge de cima para baixo */}
                    {write < 955 && <div style={{ position: "absolute", left: 14, top: 14, width: 420, height: 540, background: "#fff", WebkitMaskImage: `linear-gradient(180deg, transparent ${(write - 190) * 0.606}px, #000 ${write * 0.606}px)`, maskImage: `linear-gradient(180deg, transparent ${(write - 190) * 0.606}px, #000 ${write * 0.606}px)` }} />}
                    <div style={{ position: "absolute", left: 14, top: 14, width: 420, height: 540, background: "#fff", opacity: kf(t, [56.05, 56.35], [0.75, 0]) }} />
                  </div>
                )}
              </>
            )}
          </Tracked>
        ))}
      </AbsoluteFill>
      <Fill color="#fff" style={{ opacity: wash }} />
    </AbsoluteFill>
  );
};

const TAGS = ["#badbreath", "#creatorsearchinsights", "#dentist", "#fyp", "#hygieneessentials", "#hygieneroutine", "#hygienetips", "#learnontiktok", "#personalhygiene", "#tiktokpartner"];
export const TIKTOKS = [
  { label: "WHITE TONGUE HYGIENE TIP", caption: "Best Hygiene tip HYGIENE TIP Gargle Salt water-lemo...", views: "368.1k" },
  { label: "Bad Breath part 8 Tongue Scraper Alternatives", caption: "Reply to @leomichelleox Yup! A spoon is a great...", views: "892.5k" },
  { label: undefined, caption: "If you ever wondered how these girls are acting retire...", views: "892.5k" },
  { label: undefined, caption: "diary of a girl with bad morning breath does anyon...", views: "371.6k" },
  { label: "FREE BIO HACKS", caption: "Here you go—these 5 FREE biohacks are backed by scien", views: "1.2M" },
];

export const TikTokCard: React.FC<{ i: number; w?: number; style?: React.CSSProperties }> = ({ i, w = 230, style }) => {
  const v = TIKTOKS[i % TIKTOKS.length];
  return (
    <div style={{ position: "absolute", width: w, fontFamily: INTER, background: "#fff", borderRadius: 10, border: "1px solid #ececf0", overflow: "hidden", boxShadow: "0 6px 18px rgba(0,0,0,0.08)", ...style }}>
      <div style={{ position: "relative", width: w, height: w * 1.55 }}>
        <PhoneCard w={w} h={w * 1.55} seed={500 + i} label={v.label} labelColor={i % 5 === 1 ? "#fff" : "#fff"} radius={0} style={{ boxShadow: "none" }} />
        <div style={{ position: "absolute", left: 10, bottom: 8, color: "#fff", fontSize: w * 0.055, fontWeight: 600 }}>▷ {v.views}</div>
        <div style={{ position: "absolute", right: 8, top: 8, width: w * 0.1, height: w * 0.1, borderRadius: "50%", background: "rgba(255,255,255,0.7)" }} />
      </div>
      <div style={{ padding: "8px 10px", fontSize: w * 0.048, color: "#444", height: w * 0.16 }}>{v.caption}</div>
    </div>
  );
};

/** Tampas da entrada: [x, y, largura, altura, início, fim, cor] em pixels da placa insA. */
const SIDE = "#fafafd";
const INSP_ROWS: [number, number, number, number, number, number, string?][] = [
  [44, 462, 290, 72, 1767, 1774, SIDE],
  ...[103, 162, 225, 279, 334, 388, 441, 494, 553, 612, 669].map((y, i) => [44, 460 + y - 27, 290, 54, [1766, 1767.5, 1769, 1770.5, 1771.5, 1771.5, 1773, 1774.5, 1776.5, 1778, 1779.5][i], [1773, 1774.5, 1776, 1777.5, 1778.5, 1778.5, 1780, 1781.5, 1783.5, 1785, 1786.5][i], SIDE] as [number, number, number, number, number, number, string]),
  [44, 460 + 825, 290, 90, 1780.5, 1787, SIDE],
  [44, 460 + 916, 290, 104, 1781.5, 1788, SIDE],
  [44, 460 + 1021, 290, 60, 1783, 1790, SIDE],
  [340, 464, 700, 112, 1773, 1779],
  [340, 578, 345, 50, 1775, 1783],
  [688, 578, 240, 50, 1777, 1785],
  [928, 578, 130, 50, 1779, 1787],
  [340, 642, 1540, 58, 1779, 1787],
  [1886, 642, 72, 58, 1780.5, 1786],
  ...[[452, 110], [564, 194], [758, 92], [850, 56], [906, 168], [1074, 152], [1226, 112], [1338, 134], [1472, 154], [1626, 136], [1762, 130]].map(([x, w], i) => [x, 700, w, 54, [1773, 1774.5, 1777, 1779, 1781, 1784, 1786, 1788, 1790, 1792, 1794][i], [1777, 1778.5, 1781, 1783, 1785, 1788, 1790, 1792, 1794, 1796, 1797.5][i]] as [number, number, number, number, number, number]),
  [560, 1348, 1140, 48, 1778, 1784],
];
/** Lupa na tela do original: quadro, centro do aro (x, y), diâmetro do aro e opacidade. */
const LUPA = [
  [1771, 1078, 1080, 215, 0.2], [1772, 1082, 973, 215, 0.55], [1774, 1103, 801, 215, 0.85], [1776, 1134, 692, 215, 1], [1778, 1139, 666, 215, 1], [1780, 1136, 640, 215, 1],
  [1784, 1135, 624, 215, 1], [1786, 1135, 618, 215, 1], [1788, 1129, 598, 212, 1], [1790, 1098, 583, 205, 0.85], [1791, 1056, 577, 196, 0.75], [1792, 1012, 565, 186, 0.68],
  [1793, 926, 562, 165, 0.55], [1794, 802, 557, 142, 0.45], [1795, 790, 557, 138, 0.38], [1795.8, 785, 557, 136, 0],
];
const LUPA_K = LUPA.map((r) => r[0]);
const CARD_K = [1795.3, 1800, 1805, 1811.7, 1818.2];

/**
 * 0:59 — modo de pesquisa autônoma: a janela empurra os roteiros para cima, a lupa e as
 * hashtags entram e depois os TikToks recomendados. Duas placas do original (moldura
 * inteira e plano mais próximo), cada uma com a câmera rastreada quadro a quadro.
 */
export const Inspiration: React.FC = () => {
  const t = useT(INSPIRATION[0]);
  const k = t * 30 + 1 - (t < 59.2 ? 0.8 : 0);
  const tt = t + (t < 59.3 ? 0.25 : 0) / 30;
  const K = (ks: number[], vs: number[]) => kf(k, ks, vs, Easing.linear);
  const near = k >= 1796;
  const blur = near ? K([1850.5, 1852.5, 1854.5, 1856.5], [0, 4, 9, 16]) : K([1769, 1773], [4, 0]);
  const L = (j: number) => K(LUPA_K, LUPA.map((r) => r[j]));
  const [lx, ly, ld, lo] = [L(1), L(2), L(3) / 215, L(4)];
  return (
    <AbsoluteFill>
      <Fill color="#fefdfe" />
      <AbsoluteFill style={{ filter: blur > 0 ? `blur(${blur}px)` : undefined }}>
        {near ? (
          <Tracked track={INSP_B as Track} t={tt}>
            <Plate name="insB0" track={INSP_B as Track} />
            {[385, 713, 1041, 1368, 1694].map((x, i) => {
              const p = K([CARD_K[i], CARD_K[i] + 8], [0, 1]);
              return p <= 0 ? null : <PlatePart key={i} name="insB" track={INSP_B as Track} x={x} y={380} w={308} h={592} style={{ borderRadius: 14, opacity: 0.42 + 0.58 * p, transform: `scale(${0.66 + 0.34 * p})` }} />;
            })}
          </Tracked>
        ) : (
          <AbsoluteFill style={{ transform: k < 1783 ? `scaleX(${K([1779, 1783], [1.022, 1])})` : undefined }}>
          <Tracked track={INSP_A as Track} t={tt}>
            <Plate name="insA" track={INSP_A as Track} />
            {INSP_ROWS.map(([x, y, w, h, a, b, c], i) => (
              <Cover key={i} x={x} y={y} w={w} h={h} o={K([a, b], [1, 0])} color={c ?? "#fefefe"} />
            ))}
          </Tracked>
          </AbsoluteFill>
        )}
        {k > 1789 && lo > 0 && <div style={{ position: "absolute", left: lx - 300, top: ly - 300, width: 600, height: 600, background: "radial-gradient(circle, rgba(251,244,222,0.85) 0%, rgba(253,249,236,0.6) 50%, rgba(255,255,255,0) 72%)", opacity: K([1789, 1791, 1794, 1796], [0, 0.9, 0.9, 0]) }} />}
        {lo > 0 && (
          <svg width={500} height={400} viewBox="0 0 500 400" style={{ position: "absolute", left: lx - 235, top: ly - 188, opacity: lo, transformOrigin: "235px 188px", transform: `scale(${ld})`, filter: "drop-shadow(0 5px 6px rgba(80,60,20,0.22))" }}>
            <circle cx={235} cy={188} r={117} fill="#fbf2e1" />
            <path d="M320 264 L355 291" stroke="#fbf2e1" strokeWidth={52} strokeLinecap="round" />
            <circle cx={235} cy={188} r={95} fill="#fbf2e1" stroke="#000" strokeWidth={24} />
            <path d="M320 264 L355 291" stroke="#fbf2e1" strokeWidth={46} strokeLinecap="round" />
            <path d="M311 258 C306 268 312 276 320 284 L338 301 C350 312 366 308 371 295 C375 282 367 275 357 269 L326 255 C320 252 314 253 311 258 Z" fill="#000" />
          </svg>
        )}
      </AbsoluteFill>
      <Fill color="#fefdfe" style={{ opacity: K([1844, 1848, 1852, 1854, 1856], [0, 0.2, 0.46, 0.68, 0.9]) }} />
    </AbsoluteFill>
  );
};

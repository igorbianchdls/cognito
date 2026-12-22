import React from "react";
import { Plate, PlatePart, Track, Tracked } from "../components/Tracked";
import BR0 from "../track/briefs_c0.json";
import BR1 from "../track/briefs_c1.json";
import BR2 from "../track/briefs_c2.json";
import BR3 from "../track/briefs_c3.json";
import BR4 from "../track/briefs_c4.json";
import INSP_TRACK from "../track/insp.json";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { Fill } from "../components/Background";
import { ParkerSidebar, Window } from "../components/AppUI";
import { PhoneCard } from "../components/Media";
import { INTER } from "../theme";
import { easeOut, kf } from "../util";
import { useT } from "./common";

export const BRIEFS: [number, number] = [55.98, 59.05];
export const INSPIRATION: [number, number] = [59.0, 62.05];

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

export const InspirationWindow: React.FC<{ cards: number; cardIn?: (i: number) => number; showSearch?: number; recreate?: boolean }> = ({
  cards,
  cardIn = () => 1,
  showSearch = 0,
  recreate,
}) => (
  <Window w={1700} h={1000} radius={14}>
    <ParkerSidebar active="TikTok" width={260} />
    <div style={{ flex: 1, padding: "26px 32px", position: "relative" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div style={{ width: 34, height: 34, borderRadius: 8, border: "1.5px solid #c7d6fb", color: "#3c6be0", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16 }}>▷</div>
        <div>
          <div style={{ fontSize: 22, fontWeight: 600 }}>TikTok Inspiration</div>
          <div style={{ fontSize: 13, color: "#888" }}>Parker-recommended videos tailored for your brand</div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 30, marginTop: 22, fontSize: 14, borderBottom: "1px solid #ececf0" }}>
        <div style={{ color: "#3c6be0", borderBottom: "2px solid #3c6be0", paddingBottom: 10 }}>◷ This Week&apos;s Recommendations</div>
        <div style={{ color: "#666" }}>≡ All Recommendations</div>
        <div style={{ color: "#666" }}>♡ Favorites</div>
      </div>
      <div style={{ display: "flex", gap: 10, marginTop: 18, alignItems: "center" }}>
        <div style={{ fontSize: 12, color: "#3c6be0", border: "1px solid #c7d6fb", borderRadius: 6, padding: "5px 10px" }}>⚲ Filter</div>
        <div style={{ flex: 1, height: 30, border: "1px solid #ececf0", borderRadius: 6 }} />
      </div>
      <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap", opacity: cards > 0 ? 1 : 0 }}>
        {TAGS.map((tg) => (
          <span key={tg} style={{ fontSize: 12, fontWeight: 600, background: "#f3f3f6", borderRadius: 6, padding: "4px 8px", color: "#333" }}>{tg}</span>
        ))}
      </div>
      {showSearch > 0 && (
        <div style={{ position: "absolute", left: 0, right: 0, top: 360, display: "flex", justifyContent: "center", opacity: showSearch }}>
          <svg viewBox="0 0 100 100" width={200} style={{ transform: `scale(${0.6 + 0.4 * showSearch}) rotate(${(1 - showSearch) * -30}deg)` }}>
            <circle cx={42} cy={42} r={30} fill="#FBF6E6" stroke="#111" strokeWidth={8} />
            <path d="M64 64 L88 88" stroke="#111" strokeWidth={12} strokeLinecap="round" />
            <path d="M26 36 C30 28 38 24 46 24" stroke="#fff" strokeWidth={5} fill="none" strokeLinecap="round" />
          </svg>
        </div>
      )}
      <div style={{ position: "relative", marginTop: 26, height: 420 }}>
        {Array.from({ length: cards }).map((_, i) => {
          const p = cardIn(i);
          return <TikTokCard key={i} i={i} w={230} style={{ left: i * 252, top: (1 - p) * 40, opacity: p }} />;
        })}
      </div>
      <div style={{ position: "absolute", left: 32, right: 32, bottom: 26, fontSize: 12, color: "#999", textAlign: "center" }}>
        These are this week&apos;s recommendations. You&apos;ll be getting more recommended videos as Parker continues to research and curate content for your brand.
      </div>
      {recreate && (
        <div style={{ position: "absolute", right: 34, bottom: 60, width: 260, height: 54, borderRadius: 8, background: "linear-gradient(180deg, #8f80e0, #7a6bd0)", color: "#fff", fontSize: 20, display: "flex", alignItems: "center", justifyContent: "center" }}>
          Recreate
        </div>
      )}
    </div>
  </Window>
);

/**
 * 0:59 — modo de pesquisa autônoma: lupa, hashtags e depois os TikToks recomendados.
 * A tela é o screenshot do app extraído do original (placa) e a câmera é rastreada
 * quadro a quadro (src/track/insp.json); as partes que entram são animadas por cima.
 */
const INSP_CARDS = [540, 870, 1202, 1534, 1868];
export const Inspiration: React.FC = () => {
  const t = useT(INSPIRATION[0]);
  const tr = INSP_TRACK as Track;
  const search = kf(t, [58.98, 59.1], [0, 1], easeOut) * kf(t, [59.7, 59.9], [1, 0]);
  const tags = kf(t, [59.1, 59.85], [0, 1]);
  const blur = kf(t, [61.7, 61.85], [0, 10]);
  const flash = kf(t, [61.72, 61.86], [0, 1]);
  return (
    <AbsoluteFill>
      <Fill color="#fff" />
      <AbsoluteFill style={{ filter: `blur(${blur}px)` }}>
        <Tracked track={tr} t={t}>
          <Plate name="insp" track={tr} />
          {/* hashtags aparecem da esquerda para a direita: cobre o que ainda não entrou */}
          <div style={{ position: "absolute", left: 630 + 1650 * tags, top: 462, width: 1700, height: 56, background: "#fff" }} />
          {INSP_CARDS.map((x, i) => {
            const p = kf(t, [59.88 + i * 0.2, 60.1 + i * 0.2], [0, 1], easeOut);
            return (
              <React.Fragment key={i}>
                <div style={{ position: "absolute", left: x - 6, top: 560, width: 316, height: 610, background: "#fff" }} />
                <PlatePart name="insp" track={tr} x={x - 6} y={560} w={316} h={610} style={{ opacity: p, transform: `translateY(${(1 - p) * 40}px) scale(${0.92 + 0.08 * p})` }} />
              </React.Fragment>
            );
          })}
          {search > 0 && (
            <div style={{ position: "absolute", left: kf(t, [59.1, 59.4], [1420, 1468], easeOut) - 160, top: kf(t, [59.1, 59.4, 59.6], [945, 822, 852], easeOut) - 160, width: 320, height: 320, opacity: search }}>
              <svg viewBox="0 0 100 100" width={320} style={{ transform: `scale(${0.6 + 0.4 * search}) rotate(${(1 - search) * -30}deg)` }}>
                <circle cx={42} cy={42} r={30} fill="#FBF6E6" stroke="#111" strokeWidth={8} />
                <path d="M64 64 L88 88" stroke="#111" strokeWidth={12} strokeLinecap="round" />
              </svg>
            </div>
          )}
        </Tracked>
      </AbsoluteFill>
      <Fill color="#fff" style={{ opacity: flash }} />
    </AbsoluteFill>
  );
};

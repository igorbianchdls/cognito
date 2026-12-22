import React from "react";
import { AbsoluteFill, staticFile } from "remotion";
import { Checker, Fill } from "../components/Background";
import { cameraAt } from "../components/CameraTrack";
import { Cursor } from "../components/Icons";
import { MascotTracked } from "../components/MascotTrack";
import { Track, Tracked, trackPoint } from "../components/Tracked";
import { INTER } from "../theme";
import FLOW from "../track/wfF.json";
import CARDS from "../track/wfcards.json";
import TIKTOK from "../track/wfT.json";
import { kf } from "../util";
import { useT } from "./common";

export const WORKFLOW: [number, number] = [61.9, 73.37];

const LIN = (n: number) => n;
const CREAM = "rgb(253,250,241)";
const FW = 2240;
const FH = 1780;
const KF = (k: number, ks: number[], v: number[]) => kf(k, ks, v, LIN);

/** Pedaço da placa do fluxograma, em coordenadas da própria placa. */
const Bit: React.FC<{ x: number; y: number; w: number; h: number; style?: React.CSSProperties; children?: React.ReactNode }> = ({ x, y, w, h, style, children }) => (
  <div style={{ position: "absolute", left: x, top: y, width: w, height: h, backgroundImage: `url(${staticFile("media/plates/wfP.jpg")})`, backgroundSize: `${FW}px ${FH}px`, backgroundPosition: `${-x}px ${-y}px`, ...style }}>{children}</div>
);

// pílulas: [x, y, w, h, quadro em que nasce]
const PILLS: [number, number, number, number, number][] = [
  [375, 591, 320, 95, 1888],
  [957, 591, 322, 95, 1881],
  [1545, 591, 323, 95, 1890],
  [941, 846, 358, 96, 1910],
];
const PillIn: React.FC<{ p: (typeof PILLS)[number]; k: number }> = ({ p: [x, y, w, h, k0], k }) => {
  const q = k - k0;
  if (q < 0) return null;
  const sx = KF(q, [0, 3, 8, 12, 15], [0.12, 0.45, 0.86, 1.04, 1]);
  const sy = KF(q, [0, 3, 8, 12, 15], [0.1, 0.42, 0.86, 1.04, 1]);
  const m = 34;
  return (
    <div style={{ position: "absolute", left: x - m, top: y - m, width: w + 2 * m, height: h + 2 * m, transform: `scale(${sx}, ${sy})`, opacity: KF(q, [0, 3], [0, 1]) }}>
      <Bit x={x - m} y={y - m} w={w + 2 * m} h={h + 2 * m} style={{ left: 0, top: 0, clipPath: `inset(${m - 8}px 0 0 ${m - 10}px round ${h / 2}px)` }} />
      {/* conteúdo entra depois da forma */}
      <div style={{ position: "absolute", left: m + 12, top: m + 9, width: w - 24, height: h - 18, borderRadius: h, background: "#fff", opacity: KF(q, [9, 17], [1, 0]) }} />
      <div style={{ position: "absolute", left: m, top: m, width: w, height: h, borderRadius: h, background: "rgb(250,238,188)", opacity: KF(q, [2, 9], [1, 0]) }} />
    </div>
  );
};

// início de cada linha de código na placa
const ROWX = [1316, 1355, 1359, 0, 1362, 1337, 0, 1362, 1343, 0, 1370, 1343, 0, 1362, 1369, 0, 1363, 1382].map((d) => (d ? ((d - 1045) / 0.5445 + 58.3) / 0.9828 + 140 : 0));

const Flow: React.FC<{ k: number }> = ({ k }) => {
  const top = KF(k, [1891, 1896, 1902], [0, 430, 640]);
  const low = KF(k, [1904, 1908, 1914, 1917], [0, 0.35, 0.8, 1]);
  const card = KF(k, [1929, 1932, 1938, 1942], [0.55, 0.8, 0.97, 1]);
  return (
    <>
      {top > 0 && <Bit x={500} y={440} w={1250} h={160} style={{ clipPath: `inset(0 ${625 - Math.min(625, top) }px 0 ${623 - Math.min(623, top)}px)` }} />}
      {low > 0 && (
        <>
          <Bit x={500} y={680} w={Math.round(623 * low)} h={150} style={{ opacity: Math.min(1, low * 2) }} />
          <Bit x={1750 - Math.round(627 * low)} y={680} w={Math.round(627 * low)} h={150} style={{ opacity: Math.min(1, low * 2) }} />
          <Bit x={1100} y={680} w={46} h={170 * KF(k, [1906, 1913], [0, 1])} />
        </>
      )}
      {PILLS.map((p, i) => (
        <PillIn key={i} p={p} k={k} />
      ))}
      {k > 1922 && <Bit x={1090} y={940} w={60} h={90 * KF(k, [1922, 1930], [0, 1])} />}
      {k > 1929 && (
        <div style={{ position: "absolute", left: 480, top: 1010, width: 1240, height: 640, transform: `scale(${card}, ${KF(k, [1929, 1932, 1938, 1942], [0.2, 0.55, 0.96, 1])})`, transformOrigin: "50% 8%", opacity: KF(k, [1929, 1932], [0, 1]) }}>
          <Bit x={480} y={1010} w={1240} h={640} style={{ left: 0, top: 0 }} />
          <div style={{ position: "absolute", left: 1210 + 128 - 480 - 6, top: 46, width: 310, height: 74, background: "#fff", opacity: KF(k, [1938, 1946], [1, 0]) }} />
          {ROWX.map((x, i) => {
            const typed = KF(k, [1940.5 + i * 0.45, 1968 + i * 0.1], [0, 660]);
            if (typed >= 655) return null;
            const num = KF(k, [1939 + i * 0.8, 1941 + i * 0.8], [1, 0]);
            return (
              <React.Fragment key={i}>
                {x > 0 && <div style={{ position: "absolute", left: x - 480 + typed, top: 56 + i * 27.4, width: Math.max(0, (i < 3 ? 680 : 1130) - (x - 480) - typed), height: 27.8, background: "#fdfdfd" }} />}
                <div style={{ position: "absolute", left: 80, top: 56 + i * 27.4, width: 60, height: 27.8, background: "#fdfdfd", opacity: num }} />
              </React.Fragment>
            );
          })}
          <div style={{ position: "absolute", left: 38, top: 14, width: 1154, height: 568, borderRadius: 26, background: "rgb(250,240,196)", opacity: KF(k, [1931, 1937], [1, 0]) }} />
        </div>
      )}
    </>
  );
};

const pt = (t: number, x: number, y: number) => {
  const p = trackPoint(FLOW as Track, t, x, y);
  return `${p.x}px ${p.y}px`;
};

type Name = "A" | "B" | "C" | "D";
const pose = (n: Name, k: number) => {
  const P = CARDS.pose[n];
  const q = Math.min(P.length - 1.001, Math.max(0, k - CARDS.k0));
  const i = Math.floor(q);
  return P[i].map((a, j) => a + (P[i + 1][j] - a) * (q - i));
};
const TINT: Record<Name, [number[], number[]]> = {
  A: [[2130, 2134, 2139, 2142, 2147], [0, 0.72, 0.7, 0.45, 0]],
  C: [[2139, 2143, 2149, 2154], [0, 0.66, 0.6, 0]],
  D: [[2142, 2147, 2151, 2156], [0, 0.66, 0.55, 0]],
  B: [[2149, 2153, 2159, 2164], [0, 0.66, 0.62, 0]],
};
const Card: React.FC<{ n: Name; k: number; style?: React.CSSProperties }> = ({ n, k, style }) => {
  const [x, y, s, r] = pose(n, k);
  const [w, h] = CARDS.size[n];
  const tint = KF(k, TINT[n][0], TINT[n][1]);
  const e = n === "A" || n === "B" ? 4 : 2; // sobra de fundo em volta do recorte
  const lift = KF(k, [2058, 2068, 2140, 2160], [0.25, 1, 0.8, 0.25]);
  return (
    <div style={{ position: "absolute", left: x - w / 2, top: y - h / 2, width: w, height: h, transform: `rotate(${r}deg) scale(${s})`, filter: `drop-shadow(0 ${3 * lift}px ${6 * lift}px rgba(40,40,60,${0.2 * lift + 0.05}))`, ...style }}>
      <div style={{ position: "absolute", inset: e, borderRadius: 7, overflow: "hidden" }}>
        <div style={{ position: "absolute", left: -e, top: -e, width: w, height: h, backgroundImage: `url(${staticFile(`media/wf_${n}.jpg`)})`, backgroundSize: `${w}px ${h}px` }} />
        {tint > 0 && <div style={{ position: "absolute", inset: 0, background: `rgba(128,92,206,${tint})` }} />}
      </div>
    </div>
  );
};

const RecreateButton: React.FC<{ k: number }> = ({ k }) => {
  const K = [2168, 2171, 2174, 2178, 2182, 2186, 2190, 2194, 2196, 2198, 2199, 2200, 2201];
  const l = KF(k, K, [1249, 1043, 909, 754, 602, 510, 438, 426, 346, 95, -125, -536, -1100]);
  const r = KF(k, K, [1747, 1720, 1702, 1682, 1661, 1646, 1631, 1604, 1679, 1925, 2145, 2496, 3000]);
  const t = KF(k, K, [808, 719, 662, 596, 531, 489, 456, 447, 423, 370, 325, 247, 248]);
  const b = KF(k, K, [906, 853, 817, 778, 736, 713, 692, 677, 686, 730, 772, 844, 844]);
  const w = r - l;
  const press = KF(k, [2191, 2195], [0, 1]);
  return (
    <div style={{ position: "absolute", left: l, top: t, width: w, height: b - t, borderRadius: 0.018 * w, background: "linear-gradient(90deg, rgb(150,125,228) 0%, rgb(143,120,218) 18%, rgb(122,109,186) 50%, rgb(134,115,204) 74%, rgb(150,125,228) 100%)", border: `${Math.max(1, w * 0.0022)}px solid rgba(94,78,168,0.75)`, boxSizing: "border-box", boxShadow: press ? `inset 0 0 ${0.03 * w * press}px ${0.006 * w * press}px rgba(172,150,246,${0.8 * press})` : undefined, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: INTER, fontWeight: 500, fontSize: 0.0705 * w, letterSpacing: "-0.01em", color: "#fff" }}>
      <span style={{ opacity: KF(k, [2190, 2194, 2196, 2198, 2200], [1, 0.55, 0.38, 0.2, 0]), transform: `translateX(${0.01 * w}px)` }}>Recreate</span>
    </div>
  );
};

/** Seta: três pontas medidas quadro a quadro, com o entalhe na base. */
const Arrow: React.FC<{ k: number }> = ({ k }) => {
  const K = [2158, 2163, 2166, 2168, 2171, 2174, 2178, 2182, 2186, 2190, 2194, 2196, 2198, 2199, 2200, 2201];
  const at = (a: number[], b: number[]) => [KF(k, K, a), KF(k, K, b)];
  const tip = at([828, 905, 935, 903, 799, 793, 826, 909, 972, 1035, 1058, 1073, 1139, 1228, 1747, 2300], [385, 733, 786, 793, 769, 745, 716, 674, 650, 614, 578, 554, 554, 620, 957, 1300]);
  const a = at([800, 855, 885, 838, 721, 704, 736, 814, 885, 951, 978, 975, 939, 1026, 1300, 1700], [380, 738, 792, 814, 811, 826, 855, 832, 802, 766, 712, 739, 960, 1079, 1600, 2300]);
  const b = at([822, 880, 912, 873, 781, 799, 853, 972, 1064, 1145, 1178, 1228, 1488, 1631, 2500, 3300], [412, 762, 815, 853, 864, 856, 838, 826, 802, 772, 712, 733, 960, 1079, 1600, 2300]);
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const n = [mid[0] + (tip[0] - mid[0]) * 0.17, mid[1] + (tip[1] - mid[1]) * 0.17];
  const h = Math.hypot(tip[0] - mid[0], tip[1] - mid[1]);
  const blur = KF(k, [2158, 2166, 2172, 2178], [3, 3, 1.5, 0]);
  return (
    <svg width={1920} height={1080} style={{ position: "absolute", inset: 0, overflow: "visible", opacity: KF(k, [2156, 2159], [0, 1]), filter: blur > 0.2 ? `blur(${blur}px)` : undefined }}>
      <path d={`M${tip} L${a} L${n} L${b} Z`} fill="#000" stroke="#fff" strokeWidth={h * KF(k, [2166, 2176], [0.05, 0.3])} strokeLinejoin="miter" strokeMiterlimit={10} paintOrder="stroke" />
    </svg>
  );
};

/**
 * 1:02 — o fluxo autônomo se monta, os vídeos aparecem ao lado, a mão empilha os cards e os solta
 * na tela do TikTok; a câmera então fecha no botão "Recreate". Um plano-sequência só.
 */
export const Workflow: React.FC = () => {
  const t = useT(WORKFLOW[0]);
  const k = t * 30;
  const cam = cameraAt("wf", t);

  // janela: medida nas bordas até assentar; depois é rígida com o fluxograma
  const wk = [1857, 1860, 1863, 1866, 1869, 1872, 1875, 1878, 1884, 1890, 1896, 1902, 1905, 1908, 1911, 1914];
  const early = k < 1914;
  const W = early
    ? [KF(k, wk, [2, 38, 74, 100, 112, 128, 138, 144, 156, 160, 158, 138, 120, 88, 0, -70]), KF(k, wk, [40, 60, 78, 90, 98, 106, 112, 114, 120, 122, 121, 108, 94, 70, 8, -60]), KF(k, wk, [1915, 1879, 1843, 1819, 1806, 1791, 1780, 1774, 1762, 1759, 1761, 1780, 1798, 1830, 1917, 1990]), KF(k, wk, [1054, 1035, 1016, 1003, 995, 987, 981, 978, 972, 970, 971, 977, 984, 995, 1024, 1053])]
    : [KF(k, [1968, 1974, 1980, 1986, 1992, 1998], [-120, -10, 103, 143, 161, 169]), KF(k, [1968, 1974, 1980, 1986, 1992, 1998], [-90, 5, 85, 112, 130, 138]), KF(k, [1968, 1974, 1980, 1986, 1992, 1998], [2100, 2010, 1893, 1803, 1759, 1746]), KF(k, [1968, 1974, 1980, 1986, 1992, 1998], [1220, 1120, 1034, 993, 975, 968])];
  const pk = [1877, 1878, 1881, 1884, 1887, 1890, 1893, 1896, 1899, 1902, 1905, 1908, 1911, 1914];
  const P = early
    ? [KF(k, pk, [930, 838, 672, 450, 364, 310, 260, 230, 204, 172, 146, 108, 16, -60]), KF(k, pk, [540, 452, 390, 304, 262, 234, 208, 196, 180, 162, 146, 120, 58, -10]), KF(k, pk, [990, 1077, 1237, 1463, 1549, 1603, 1653, 1683, 1707, 1739, 1767, 1805, 1895, 1980]), KF(k, pk, [560, 610, 720, 815, 859, 887, 913, 927, 937, 953, 963, 975, 1005, 1050])]
    : [KF(k, [1968, 1974, 1980, 1986, 1992, 1998], [-60, 27, 121, 160, 179, 184]), KF(k, [1968, 1974, 1980, 1986, 1992, 1998], [-20, 50, 125, 152, 170, 177]), KF(k, [1968, 1974, 1980, 1986, 1992, 1998], [2060, 1960, 1875, 1786, 1741, 1732]), KF(k, [1968, 1974, 1980, 1986, 1992, 1998], [1170, 1085, 1011, 970, 953, 949])];
  const screen = k < 1998; // moldura em coordenadas de tela
  const frameOut = KF(k, [2084, 2088, 2091, 2095, 2100], [1, 0.75, 0.3, 0.12, 0]);

  // coluna de vídeos (coordenadas da placa)
  const colH = KF(k, [1979, 1981, 1986, 1992, 1998, 2003], [0, 0.03, 0.12, 0.76, 0.93, 1]);
  const inCol = k < 2081;
  const cardO = KF(k, [2000, 2005, 2010, 2016, 2021], [0, 0.5, 0.66, 0.88, 1]);

  const flowIn = k < 2100;
  const tik = k >= 2101;
  const zoomed = k >= 2168;
  const tBlur = KF(k, [2102, 2106, 2109, 2112, 2115], [6, 4.5, 3, 1.4, 0]);
  const winR = KF(k - 1, [2168, 2171, 2174, 2178, 2182, 2186, 2190, 2194, 2196, 2198, 2199, 2201], [1783, 1768, 1759, 1750, 1738, 1732, 1747, 1819, 1930, 2250, 2500, 3300]);
  const winB = KF(k - 1, [2168, 2171, 2174, 2178, 2182, 2186, 2190, 2194, 2196, 2198, 2199, 2200, 2201], [936, 894, 868, 838, 805, 790, 781, 793, 823, 903, 954, 1037, 1100]);

  // mão
  const [bx, by, bs, br] = pose("B", k);
  const held = k >= 2060 && k < 2126;
  const a = ((br - 90) * Math.PI) / 180;
  const hx = held ? bx + Math.cos(a) * 218 * bs : KF(k, [2034, 2036, 2040, 2046, 2052, 2060], [-40, 5, 222, 1351, 1590, 1622]);
  const hy = held ? by + Math.sin(a) * 218 * bs : KF(k, [2034, 2036, 2040, 2046, 2052, 2060], [60, 78, 200, 256, 214, 206]);
  const hx2 = KF(k, [2126, 2130, 2134], [1350, 1672, 1960]);
  const hy2 = KF(k, [2126, 2130, 2134], [58, 110, 60]);

  return (
    <AbsoluteFill>
      <Fill color="#fdfcfa" />
      {early && <Checker a="rgb(133,120,199)" b="rgb(126,113,192)" cell={cam.cell} x={cam.x} y={cam.y} />}
      {!early && k < 1974 && <Fill color={CREAM} />}
      {flowIn && (
        <AbsoluteFill style={{ opacity: frameOut }}>
          {screen && (early || k >= 1968) && (
            <>
              <div style={{ position: "absolute", left: W[0], top: W[1], width: W[2] - W[0], height: W[3] - W[1], background: "#fdfdfd", borderRadius: 24, opacity: KF(k, [1857, 1866], [0.86, 1]), boxShadow: early ? undefined : "8px 9px 14px rgba(120,115,95,0.42)" }} />
              {(k > 1877 || !early) && <div style={{ position: "absolute", left: P[0], top: P[1], width: P[2] - P[0], height: P[3] - P[1], background: CREAM, border: "2px solid rgb(250,240,200)", boxSizing: "border-box", borderRadius: 5 }} />}
            </>
          )}
          <div style={{ position: "absolute", inset: 0, clipPath: screen && k >= 1968 ? `polygon(${[[P[0], P[1]], [P[2], P[1]], [P[2], P[3]], [P[0], P[3]]].map(([x, y]) => `${x}px ${y}px`).join(",")})` : undefined }}>
          <Tracked track={FLOW as Track} t={t}>
            {!screen && (
              <>
                <div style={{ position: "absolute", left: 339.6, top: 658.4, width: 2421.4, height: 1282, background: "#fff", borderRadius: 36, boxShadow: "12px 13px 20px rgba(120,115,95,0.42)" }} />
                <div style={{ position: "absolute", left: 362.5, top: 718.1, width: 2377, height: 1193, background: CREAM, border: "3px solid rgb(250,240,200)", boxSizing: "border-box", borderRadius: 8 }} />
              </>
            )}
            {/* o que passa do topo do painel some atrás da barra da janela */}
            <div style={{ position: "absolute", left: 0, top: 0, width: 2800, height: 2000, clipPath: k >= 1998 ? "inset(722px 0 0 0)" : undefined }}>
              <Flow k={k} />
            </div>
            {colH > 0 && <div style={{ position: "absolute", left: 1868, top: 738 + (1 - colH) * 581, width: 852, height: 1162.6 * colH, background: "#fff", border: "2.5px solid rgb(242,236,216)", borderRadius: 12, boxSizing: "border-box" }} />}
          </Tracked>
          </div>
          {inCol && k > 1999 && (
            <AbsoluteFill style={{ opacity: cardO, clipPath: `polygon(${[[1871, 741], [2717, 741], [2717, 1898], [1871, 1898]].map(([x, y]) => pt(t, x, y)).join(",")})` }}>
              {(["C", "D"] as Name[]).map((n) => <Card key={n} n={n} k={k} />)}
              {k < 2060 && (["A", "B"] as Name[]).map((n) => <Card key={n} n={n} k={k} />)}
            </AbsoluteFill>
          )}
        </AbsoluteFill>
      )}
      {k < 1940 && (
        <div style={{ position: "absolute", inset: 0, opacity: KF(k, [1868.5, 1872], [0, 1]), filter: k < 1877 ? `blur(${KF(k, [1870, 1873, 1877], [9, 5, 0])}px)` : undefined }}>
          <MascotTracked t={t} />
        </div>
      )}
      {tik && !zoomed && (
        <div style={{ position: "absolute", inset: 0, filter: tBlur > 0.2 ? `blur(${tBlur}px)` : undefined, opacity: KF(k, [2101, 2103], [0, 1]) }}>
          <Tracked track={TIKTOK as Track} t={t}>
            <div style={{ position: "absolute", inset: 0, backgroundImage: `url(${staticFile("media/plates/wfT.jpg")})`, backgroundSize: "1920px 1080px" }} />
            {k >= 2134 && (
              <div style={{ position: "absolute", left: 1440 + 158 * (1 - KF(k, [2134, 2142, 2148, 2154], [0, 0.5, 0.82, 1])), width: 325 * KF(k, [2134, 2142, 2148, 2154], [0.05, 0.52, 0.85, 1]), top: 889 + 32 * (1 - KF(k, [2134, 2142, 2148, 2154], [0, 0.55, 0.84, 1])), height: 64 * KF(k, [2134, 2142, 2148, 2154], [0.1, 0.55, 0.84, 1]), borderRadius: 6, background: "linear-gradient(90deg, rgb(150,125,228), rgb(122,109,186) 50%, rgb(150,125,228))", display: "flex", alignItems: "center", justifyContent: "center", color: `rgba(255,255,255,${KF(k, [2149, 2155], [0, 1])})`, fontFamily: INTER, fontWeight: 500, fontSize: 23 }}>
                Recreate
              </div>
            )}
          </Tracked>
        </div>
      )}
      {zoomed && <div style={{ position: "absolute", left: -200, top: -200, width: winR + 200, height: winB + 200, background: "#fefefe", borderRadius: KF(k, [2168, 2182, 2196, 2200], [30, 52, 70, 120]), border: "2px solid rgb(196,194,200)", boxSizing: "border-box", boxShadow: "0 26px 50px rgba(120,115,110,0.28)" }} />}
      {(k >= 2081 || (k >= 2060 && inCol)) && (
        <>
          {!inCol && <Card n={k > 2084 && k < 2133 ? "D" : "C"} k={k} />}
          {!inCol && <Card n={k > 2084 && k < 2133 ? "C" : "D"} k={k} />}
          <Card n="A" k={k} />
          <Card n="B" k={k} />
        </>
      )}
      {zoomed && <RecreateButton k={k - 1} />}
      {k >= 2156 && <Arrow k={k - 1} />}
      {k > 2034 && k < 2134 && <Cursor size={66} hand style={{ left: (k < 2126 ? hx : hx2) - 34, top: (k < 2126 ? hy : hy2) - 30, transform: `rotate(-14deg) scale(${held ? 0.94 : 1})` }} />}
    </AbsoluteFill>
  );
};

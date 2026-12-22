import React from "react";
import { AbsoluteFill, Audio, OffthreadVideo, Sequence, Series, staticFile, useCurrentFrame } from "remotion";
import { MotionBlur } from "./components/MotionBlur";
import { Captions } from "./components/Captions";
import { KEEP_RANGES, f } from "./timeline";
import { INTRO, Intro } from "./scenes/Intro";
import { LOGOS, Logos } from "./scenes/Logos";
import { PILL, PillScene } from "./scenes/Pill";
import { DOCS, Docs } from "./scenes/Docs";
import { MASCOT_IN, MascotIn } from "./scenes/Supplement";
import { DASHBOARD, Dashboard, INTEGRATIONS, Integrations } from "./scenes/Dashboard";
import { CHAT, Chat } from "./scenes/Chat";
import { IDEAS, Ideas } from "./scenes/Ideas";
import { ADS_MANAGER, AdsManager, SHELVES, Shelves } from "./scenes/Trained";
import { BRIEFS, Briefs, INSPIRATION, Inspiration } from "./scenes/Research";
import { SCRIPTS, Scripts } from "./scenes/Scripts";
import { WORKFLOW, Workflow } from "./scenes/Workflow";
import { CAROUSEL, CELEBRATE, Carousel, Celebrate, FACES, Faces, GRID, Grid } from "./scenes/Finale";
import { END, End, TWEET, Tweet } from "./scenes/Outro";

type Scene = [range: [number, number], C: React.FC];

// Motion blur de câmera (como o "pixel motion blur" do After Effects): cada quadro
// é a média de N sub-quadros dentro do obturador. 0 desliga (prévia rápida).
const MB_SAMPLES = Number(process.env.REMOTION_MB_SAMPLES ?? 16);
// Cenas com plates grandes em matrix3d (uma camada por amostra) estouram a memória
// do Chrome com 16 amostras; nelas o blur usa menos sub-quadros.
const MB_CAP = new Map<React.FC, number>([[Inspiration, 6], [Carousel, 6], [PillScene, 8], [Docs, 8], [Chat, 1]]);

// Ordem importa: cenas posteriores ficam por cima nas sobreposições.
const SCENES: Scene[] = [
  [INTRO, Intro],
  [LOGOS, Logos],
  [MASCOT_IN, MascotIn],
  [PILL, PillScene],
  [DOCS, Docs],
  [DASHBOARD, Dashboard],
  [INTEGRATIONS, Integrations],
  [CHAT, Chat],
  [IDEAS, Ideas],
  [SHELVES, Shelves],
  [ADS_MANAGER, AdsManager],
  [BRIEFS, Briefs],
  [INSPIRATION, Inspiration],
  [WORKFLOW, Workflow],
  [SCRIPTS, Scripts],
  [GRID, Grid],
  [CELEBRATE, Celebrate],
  [FACES, Faces],
  [CAROUSEL, Carousel],
  [TWEET, Tweet],
  [END, End],
];

/**
 * Push-in lento e contínuo em toda cena: no original a câmera nunca fica parada
 * (a energia de movimento quadro a quadro nunca chega a zero), o que dá vida às
 * telas "estáticas".
 */
// cenas em que a câmera veio medida quadro a quadro do original: sem push-in artificial
const MEASURED = new Set<React.FC>([Chat, Tweet, Carousel, Logos, PillScene, Docs, Intro, Briefs, Celebrate, Faces, Grid, Shelves, Workflow, Integrations, Inspiration, Dashboard, MascotIn, AdsManager, Ideas, Scripts]);

const Drift: React.FC<{ frames: number; children: React.ReactNode }> = ({ frames, children }) => {
  const frame = useCurrentFrame();
  const p = frames ? Math.min(1, Math.max(0, frame / frames)) : 0;
  return <AbsoluteFill style={{ transform: `scale(${1 + 0.025 * p})` }}>{children}</AbsoluteFill>;
};

/** Linha do tempo no tempo do vídeo original. */
export const Full: React.FC<{ captions?: boolean }> = ({ captions = true }) => (
  <AbsoluteFill style={{ background: "#000" }}>
    {SCENES.map(([[a, b], S], i) => (
      <Sequence key={i} from={f(a)} durationInFrames={f(b) - f(a)} layout="absolute-fill" style={{ isolation: "isolate" }}>
        <MotionBlur samples={Math.min(MB_SAMPLES, MB_CAP.get(S) ?? MB_SAMPLES)}>
          <Drift frames={MEASURED.has(S) ? 0 : f(b) - f(a)}>
            <S />
          </Drift>
        </MotionBlur>
      </Sequence>
    ))}
    {captions && <Captions />}
  </AbsoluteFill>
);

/** Vídeo final: concatena só os trechos animados. */
export const Main: React.FC = () => (
  <AbsoluteFill style={{ background: "#000" }}>
    <Series>
      {KEEP_RANGES.map(([a, b], i) => (
        <Series.Sequence key={i} durationInFrames={f(b) - f(a)}>
          <Sequence from={-f(a)} layout="absolute-fill">
            <Full />
          </Sequence>
        </Series.Sequence>
      ))}
    </Series>
    <Audio src={staticFile("audio.m4a")} />
  </AbsoluteFill>
);

/** Original em cima, réplica embaixo (metade da resolução cada). */
export const Compare: React.FC = () => (
  <AbsoluteFill style={{ background: "#111" }}>
    <div style={{ position: "absolute", left: 480, top: 0, width: 960, height: 540, overflow: "hidden" }}>
      <OffthreadVideo src={staticFile("reference.mp4")} muted style={{ width: 960, height: 540 }} />
    </div>
    <div style={{ position: "absolute", left: 480, top: 540, width: 960, height: 540, overflow: "hidden" }}>
      <div style={{ width: 1920, height: 1080, transform: "scale(0.5)", transformOrigin: "0 0", position: "relative" }}>
        <Full />
      </div>
    </div>
  </AbsoluteFill>
);

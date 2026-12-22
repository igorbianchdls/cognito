import { loadFont } from "@remotion/fonts";
import type React from "react";
import { staticFile } from "remotion";

// Fontes locais (public/fonts, licença OFL): o render não depende de rede.
const load = (family: string, file: string, weight?: string) => {
  loadFont({ family, url: staticFile(`fonts/${file}`), weight });
  return family;
};

export const INTER = load("Inter", "inter.woff2", "400 800");
export const DISPLAY = load("Caprasimo", "caprasimo.woff2");
export const SERIF = load("Young Serif", "youngserif.woff2");
// a serifada do original: Source Serif 4 no corte óptico de texto (opsz 14)
loadFont({ family: "Source Serif 4", url: staticFile("fonts/sourceserif4.woff2"), weight: "200 900" });
loadFont({ family: "Source Serif 4", url: staticFile("fonts/sourceserif4-italic.woff2"), weight: "200 900", style: "italic" });
export const SOURCE_SERIF: React.CSSProperties = { fontFamily: "'Source Serif 4'", fontVariationSettings: '"opsz" 14' };
export const THIN_SERIF = load("Instrument Serif", "instrumentserif.woff2");

export const PLEX = load("IBM Plex Sans", "plexsans700.woff2", "700");

export const C = {
  purple: "rgb(126,113,192)",
  purpleLight: "rgb(130,117,194)",
  purpleDark: "#7769B7",
  purpleFlat: "#8070C0",
  yellow: "rgb(240,208,37)",
  yellowDark: "rgb(232,196,24)",
  beige: "#F3F1ED",
  cream: "#FCF9F2",
  sticker: "#F7F0DC",
  ink: "#111111",
  wordYellow: "#ECC52A",
  wordStroke: "#2B0F10",
  wordShadow: "#4A1E14",
};

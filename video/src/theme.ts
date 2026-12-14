import { loadFont } from "@remotion/fonts";
import { staticFile } from "remotion";

// Fontes locais (public/fonts, licença OFL): o render não depende de rede.
const load = (family: string, file: string, weight?: string) => {
  loadFont({ family, url: staticFile(`fonts/${file}`), weight });
  return family;
};

export const INTER = load("Inter", "inter.woff2", "400 800");
export const DISPLAY = load("Caprasimo", "caprasimo.woff2");
export const SERIF = load("Young Serif", "youngserif.woff2");
export const THIN_SERIF = load("Instrument Serif", "instrumentserif.woff2");

export const C = {
  purple: "#7E71C0",
  purpleDark: "#7769B7",
  purpleFlat: "#8070C0",
  yellow: "#F0D025",
  yellowDark: "#E8C418",
  beige: "#F3F1ED",
  cream: "#FCF9F2",
  sticker: "#F7F0DC",
  ink: "#111111",
  wordYellow: "#ECC52A",
  wordStroke: "#2B0F10",
  wordShadow: "#4A1E14",
};

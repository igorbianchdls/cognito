import { useCurrentFrame } from "remotion";
import { FPS } from "../timeline";

/** Tempo em segundos do vídeo original; o início é arredondado ao quadro em que a cena de fato entra. */
export const useT = (start: number) => (useCurrentFrame() + Math.round(start * FPS)) / FPS;

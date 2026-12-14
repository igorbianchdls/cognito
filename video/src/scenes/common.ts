import { useCurrentFrame } from "remotion";
import { FPS } from "../timeline";

/** Tempo em segundos do vídeo original, dado o início da cena. */
export const useT = (start: number) => useCurrentFrame() / FPS + start;

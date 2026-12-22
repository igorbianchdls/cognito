import CAM from "../track/camera.json";

type Series = { k0: number; v: number[][] };
/**
 * Câmera 2D medida no fundo quadriculado do original, quadro a quadro:
 * [lado do quadrado, x, y de um cruzamento]. O "mundo" usa o lado do quadrado como unidade,
 * então um objeto parado no mundo fica em x + wx·cell, y + wy·cell.
 */
export const cameraAt = (name: keyof typeof CAM, t: number) => {
  const s = (CAM as Record<string, Series>)[name];
  const p = Math.min(s.v.length - 1, Math.max(0, t * 30 - s.k0));
  const i = Math.min(s.v.length - 2, Math.floor(p));
  const [cell, x, y] = s.v[i].map((a, j) => a + (s.v[i + 1][j] - a) * (p - i));
  return { cell, x, y };
};

import { Easing, interpolate } from "remotion";

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

export const ease = Easing.bezier(0.33, 0, 0.2, 1);
export const easeOut = Easing.bezier(0.16, 1, 0.3, 1);
export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1);

/**
 * Spline cúbica monotônica (Fritsch–Carlson) por keyframes.
 * Diferente de encadear easings segmento a segmento, a velocidade é contínua nos
 * keyframes do meio: a câmera não "freia e acelera" em cada ponto, como uma curva
 * de velocidade bem ajustada no After Effects. Valores repetidos continuam parados.
 * `startTangent` = 0 dá ease-in no início; 3 dá um ataque rápido (ease-out).
 */
const spline = (t: number, times: number[], values: number[], startTangent: number) => {
  const n = times.length;
  if (t <= times[0]) return values[0];
  if (t >= times[n - 1]) return values[n - 1];
  const h: number[] = [];
  const d: number[] = [];
  for (let k = 0; k < n - 1; k++) {
    h.push(times[k + 1] - times[k]);
    d.push(h[k] === 0 ? 0 : (values[k + 1] - values[k]) / h[k]);
  }
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0] * startTangent;
  for (let k = 1; k < n - 1; k++) {
    if (d[k - 1] * d[k] <= 0) continue;
    const w1 = 2 * h[k] + h[k - 1];
    const w2 = h[k] + 2 * h[k - 1];
    m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k]);
  }
  // limita as tangentes para não haver overshoot (monotonicidade)
  for (let k = 0; k < n - 1; k++) {
    if (d[k] === 0) {
      m[k] = 0;
      m[k + 1] = 0;
      continue;
    }
    const a = m[k] / d[k];
    const b = m[k + 1] / d[k];
    const r = a * a + b * b;
    if (r > 9) {
      const tau = 3 / Math.sqrt(r);
      m[k] = tau * a * d[k];
      m[k + 1] = tau * b * d[k];
    }
  }
  let k = 0;
  while (k < n - 2 && t > times[k + 1]) k++;
  const hk = h[k];
  if (hk === 0) return values[k + 1];
  const s = (t - times[k]) / hk;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * values[k] +
    (s3 - 2 * s2 + s) * hk * m[k] +
    (-2 * s3 + 3 * s2) * values[k + 1] +
    (s3 - s2) * hk * m[k + 1]
  );
};

/**
 * Interpola por keyframes. Com 2 keyframes usa o easing pedido; com 3 ou mais e
 * easing `easeInOut`/`ease`/`easeOut`, usa a spline contínua acima. Outros easings
 * (ex.: linear) continuam segmento a segmento.
 */
export const kf = (
  t: number,
  times: number[],
  values: number[],
  easing: (n: number) => number = easeInOut,
) => {
  if (times.length > 2) {
    if (easing === easeInOut || easing === ease) return spline(t, times, values, 0);
    if (easing === easeOut) return spline(t, times, values, 3);
  }
  return interpolate(t, times, values, { ...clamp, easing });
};

/**
 * Mola amortecida (pop-in com leve overshoot), de 0 a 1 a partir de `start`.
 * `dur` ≈ tempo até assentar; `bounce` controla o overshoot (0 = sem).
 */
export const pop = (t: number, start: number, dur = 0.5, bounce = 0.3) => {
  const x = (t - start) / dur;
  if (x <= 0) return 0;
  if (x >= 1.6) return 1;
  const zeta = 1 - bounce * 0.85;
  const w = 7.5;
  const wd = w * Math.sqrt(Math.max(1e-4, 1 - zeta * zeta));
  return 1 - Math.exp(-zeta * w * x) * (Math.cos(wd * x) + ((zeta * w) / wd) * Math.sin(wd * x));
};

export const rng = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

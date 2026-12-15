import React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { Fill } from "../components/Background";
import { ArrowUp, Cursor } from "../components/Icons";
import { INTER } from "../theme";
import { clamp, easeInOut, easeOut, kf, pop } from "../util";
import { useT } from "./common";

export const CHAT: [number, number] = [33.4, 42.2];

const PROMPT = "Hey Parker, what are 5 viral ads I could make this week?";
const CHAR_W = 13.2; // largura média do caractere a 26px

/** 0:33 — tela de chat, digitação da pergunta, clique em enviar e o loader de 3 bolas. */
export const Chat: React.FC = () => {
  const t = useT(CHAT[0]);
  const typed = Math.floor(interpolate(t, [36.45, 38.95], [0, PROMPT.length], clamp));
  const text = PROMPT.slice(0, typed);
  const caretX = 372 + text.length * CHAR_W;
  const caretOn = Math.floor(t * 2.5) % 2 === 0 || (t > 36.4 && t < 39);

  // Câmera: (escala, ponto da cena que fica no centro da tela). Durante a digitação
  // ela segue o cursor de texto pela posição contínua (sem saltos a cada letra).
  const typedSmooth = interpolate(t, [36.45, 38.95], [0, PROMPT.length], clamp);
  const focusFor = (n: number) => Math.min(Math.max(585, 372 + n * CHAR_W + 90), 1240);
  const typingFocusX = focusFor(typedSmooth);
  const keys = [33.4, 34.0, 36.2, 36.5, 38.95, 39.5, 40.0, 40.55];
  const s = kf(t, keys, [1.0, 1.0, 1.05, 2.2, 2.3, 2.3, 2.8, 4.6], easeInOut);
  const fx = kf(t, keys, [960, 960, 920, 585, focusFor(PROMPT.length), 1261, 1344, 1538], easeInOut);
  const fxTyping = t > 36.5 && t < 38.95 ? typingFocusX : fx;
  const fy = kf(t, keys, [540, 540, 540, 587, 584, 584, 586, 604], easeInOut);
  // no original a tela branca chega com o degradê da cena anterior (33,5–33,8 s) e a
  // interface aparece devagar, ainda fraca em 34,1 s
  const sceneIn = kf(t, [33.74, 33.84], [0, 1]);
  const headingIn = kf(t, [33.85, 34.7], [0, 1], easeInOut);

  // Cursor do mouse
  const cx = kf(t, [38.9, 39.5, 39.85], [1500, 1556, 1552], easeOut);
  const cy = kf(t, [38.9, 39.5, 39.85], [760, 616, 612], easeOut);
  const press = t > 39.85 && t < 40.05 ? 0.9 : 1;
  const sceneOut = kf(t, [40.75, 40.95], [1, 0]);

  // Loader
  const lt = t - 40.9;
  const ballsIn = kf(t, [40.85, 41.05], [0, 1], easeOut);
  const ballsOut = kf(t, [41.95, 42.2], [1, 0], easeInOut);

  return (
    <AbsoluteFill style={{ opacity: sceneIn }}>
      <Fill color="#fff" />
      <AbsoluteFill style={{ opacity: sceneOut * kf(headingIn, [0, 0.6], [0, 1]) }}>
        <div
          style={{
            position: "absolute",
            width: 1920,
            height: 1080,
            transformOrigin: "0 0",
            transform: `translate(${960 - fxTyping * s}px, ${540 - fy * s}px) scale(${s})`,
            fontFamily: INTER,
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 440 - (1 - headingIn) * 14,
              width: 1920,
              textAlign: "center",
              fontSize: 38,
              fontWeight: 700,
              letterSpacing: "-0.025em",
              color: `rgba(17,17,17,${0.35 + 0.65 * headingIn})`,
            }}
          >
            Good evening, Scentless
          </div>
          <div
            style={{
              position: "absolute",
              left: 336,
              top: 560,
              width: 1244,
              height: 88,
              borderRadius: 44,
              background: "#F7F7F8",
              border: "1.5px solid #E6E6EA",
              display: "flex",
              alignItems: "center",
              paddingLeft: 36,
              boxSizing: "border-box",
              opacity: 0.5 + 0.5 * headingIn,
            }}
          >
            <div style={{ fontSize: 26, color: typed ? "#3a3a40" : "#9a9aa2", whiteSpace: "pre" }}>
              {typed ? text : "How can I help you today?"}
            </div>
            {t > 36.4 && caretOn && <div style={{ width: 2.5, height: 32, background: "#222", marginLeft: 2 }} />}
            <div
              style={{
                position: "absolute",
                right: 14,
                width: 62,
                height: 62,
                borderRadius: 31,
                background: headingIn > 0.9 ? "#111" : "#9a9aa2",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transform: `scale(${press})`,
              }}
            >
              <ArrowUp size={32} />
            </div>
          </div>
          {t > 38.9 && <Cursor size={44} style={{ left: cx, top: cy, transform: `scale(${press})` }} />}
        </div>
      </AbsoluteFill>
      {t > 40.85 && (
        <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: ballsIn * ballsOut }}>
          {[0, 1, 2].map((i) => {
            const sep = interpolate(Math.sin(lt * 7 - i * 0.9), [-1, 1], [0.75, 1.05]);
            const y = (i - 1) * 250 * sep - 60;
            return (
              <div
                key={i}
                style={{
                  position: "absolute",
                  left: 960 - 118,
                  top: 540 - 118 + y,
                  width: 236,
                  height: 236,
                  borderRadius: "50%",
                  background: "radial-gradient(circle at 35% 30%, #5a5a5a 0%, #1a1a1a 45%, #050505 100%)",
                  boxShadow: "0 20px 40px rgba(0,0,0,0.25)",
                  transform: `scale(${0.4 + 0.6 * pop(t, 40.85, 0.4, 0.5)})`,
                }}
              />
            );
          })}
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

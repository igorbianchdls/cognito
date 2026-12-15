import React from "react";
import { AbsoluteFill } from "remotion";
import { Fill } from "../components/Background";
import { Window } from "../components/AppUI";
import { BriefBody } from "../components/DocContent";
import { easeInOut, easeOut, kf } from "../util";
import { useT } from "./common";

export const IDEAS: [number, number] = [42.0, 47.8];

const Rail = () => (
  <div style={{ width: 64, borderRight: "1px solid #ececf0", display: "flex", flexDirection: "column", alignItems: "center", gap: 26, paddingTop: 22, background: "#fafafb" }}>
    {Array.from({ length: 7 }).map((_, i) => (
      <div key={i} style={{ width: 22, height: 22, borderRadius: 6, background: i === 4 ? "#111" : "transparent", border: i === 4 ? "none" : "2px solid #8a8a94" }} />
    ))}
    <div style={{ flex: 1 }} />
    <div style={{ width: 26, height: 26, borderRadius: 6, background: "#6b5cd6", marginBottom: 20 }} />
    <div style={{ width: 26, height: 26, borderRadius: 13, background: "#555", marginBottom: 22 }} />
  </div>
);

const IdeaCard: React.FC<{ n: number; style?: React.CSSProperties }> = ({ n, style }) => (
  <div style={{ width: 300, height: 330, border: "1px solid #e6e6ea", borderRadius: 12, padding: 16, background: "#fff", boxSizing: "border-box", boxShadow: "0 4px 14px rgba(0,0,0,0.05)", ...style }}>
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, fontWeight: 600, color: "#444" }}>
      <span>Ad {n} NEW</span>
      <span style={{ color: "#999" }}>↗</span>
    </div>
    <div style={{ marginTop: 10, height: 226, overflow: "hidden" }}>
      <BriefBody n={n} fontSize={7.4} />
    </div>
    <div style={{ marginTop: 22, display: "flex", gap: 10, fontSize: 11, color: "#888" }}>
      <span style={{ border: "1px solid #ddd", borderRadius: 6, padding: "2px 6px" }}>Chat</span>
      <span style={{ border: "1px solid #ddd", borderRadius: 6, padding: "2px 6px" }}>Jan 2, 2026</span>
    </div>
  </div>
);

/** 0:42 — app de ideias abre e a câmera mergulha nos 5 conceitos prontos. */
export const Ideas: React.FC = () => {
  const t = useT(IDEAS[0]);
  const open = kf(t, [42.0, 42.9], [0, 1], easeOut);
  const winW = 330 + (1420 - 330) * open;
  const content = kf(t, [42.7, 43.1], [0, 1]);
  const zoom = kf(t, [43.2, 43.9, 47.8], [0, 1, 1.08], easeInOut);
  const cardsIn = (i: number) => kf(t, [42.9 + i * 0.5, 43.4 + i * 0.5], [0, 1], easeOut);
  return (
    <AbsoluteFill>
      <Fill color="#fff" />
      <AbsoluteFill style={{ perspective: 1800, opacity: kf(t, [42.0, 42.2], [0, 1]) }}>
        <div
          style={{
            position: "absolute",
            left: 960 - winW / 2,
            top: 100,
            width: winW,
            height: 910,
            transformOrigin: "50% 30%",
            transform: `translate(${zoom * 180}px, ${zoom * 140}px) scale(${1 + zoom * 0.75}) rotateX(${zoom * 28}deg) rotateZ(${zoom * -8}deg)`,
            filter: `blur(${zoom * 1.2}px)`,
          }}
        >
          <Window w={winW} h={910} radius={10} style={{ boxShadow: "0 10px 40px rgba(0,0,0,0.12)" }}>
            <Rail />
            <div style={{ width: 240, borderRight: "1px solid #ececf0", padding: 16, fontSize: 14, color: "#333", flexShrink: 0 }}>
              <div style={{ fontWeight: 600, marginBottom: 12 }}>Folders</div>
              <div style={{ height: 28, border: "1px solid #e6e6ea", borderRadius: 6, marginBottom: 12 }} />
              <div style={{ background: "#e8efff", color: "#2f5bd8", borderRadius: 6, padding: "6px 10px", marginBottom: 10 }}>All Ideas</div>
              <div style={{ display: "flex", gap: 8, fontSize: 12 }}>
                <span style={{ border: "1px solid #e6e6ea", borderRadius: 6, padding: "4px 8px" }}>New folder</span>
                <span style={{ border: "1px solid #e6e6ea", borderRadius: 6, padding: "4px 8px" }}>New board</span>
              </div>
              <div style={{ fontSize: 11, color: "#999", marginTop: 16, textAlign: "center" }}>No folders yet. Create one to get started.</div>
            </div>
            <div style={{ flex: 1, padding: "18px 24px", opacity: content, minWidth: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <div style={{ fontSize: 18, fontWeight: 600 }}>
                    Ideas <span style={{ fontSize: 12, color: "#888", fontWeight: 400 }}>for</span> <span style={{ fontSize: 12, background: "#f1f1f4", padding: "2px 6px", borderRadius: 4 }}>Scentless</span>
                  </div>
                  <div style={{ fontSize: 13, color: "#777", marginTop: 4 }}>Collect and organize hooks, headlines, and concepts across Parker.</div>
                </div>
                <div style={{ fontSize: 13, color: "#2f5bd8", border: "1px solid #cfdaf8", borderRadius: 6, padding: "6px 12px" }}>New Idea</div>
              </div>
              <div style={{ display: "flex", gap: 14, marginTop: 22, fontSize: 12, color: "#666" }}>
                {["Source", "Status", "Tag"].map((l) => (
                  <div key={l}>
                    {l}
                    <div style={{ width: 160, height: 28, border: "1px solid #e6e6ea", borderRadius: 6, marginTop: 4 }} />
                  </div>
                ))}
                <div style={{ flex: 1, height: 28, border: "1px solid #e6e6ea", borderRadius: 6, marginTop: 18 }} />
              </div>
              <div style={{ fontSize: 12, color: "#999", margin: "16px 0" }}>Showing 1 - 5 of 5 ideas</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 18 }}>
                {[1, 2, 3, 4, 5].map((n, i) => (
                  <IdeaCard key={n} n={n} style={{ opacity: cardsIn(i), transform: `translateY(${(1 - cardsIn(i)) * 30}px)` }} />
                ))}
              </div>
            </div>
          </Window>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

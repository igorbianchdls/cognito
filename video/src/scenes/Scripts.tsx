import React from "react";
import { AbsoluteFill } from "remotion";
import { Checker, Fill } from "../components/Background";
import { Window } from "../components/AppUI";
import { Cursor } from "../components/Icons";
import { INTER } from "../theme";
import { easeInOut, easeOut, kf } from "../util";
import { useT } from "./common";

export const RECREATE: [number, number] = [72.2, 73.4];
export const SCRIPTS: [number, number] = [73.3, 78.3];

/** 1:12 — zoom no botão "Recreate" e clique. */
export const Recreate: React.FC = () => {
  const t = useT(RECREATE[0]);
  // medido no original: a câmera fecha no botão e, depois do clique, mergulha nele
  // (o roxo do botão enche a tela) até a próxima cena
  const RK = [72.2, 72.6, 73.0, 73.15, 73.42];
  const s = kf(t, RK, [1.7, 2.54, 3.35, 3.6, 18], easeInOut);
  const bx = kf(t, RK, [1300, 1240, 1050, 1010, 960], easeInOut);
  const by = kf(t, RK, [760, 690, 576, 566, 540], easeInOut);
  const cx = kf(t, [72.2, 72.6, 73.0], [1010, 780, 1020], easeOut);
  const cy = kf(t, [72.2, 72.6, 73.0], [930, 780, 690], easeOut);
  const press = t > 72.98 && t < 73.12 ? 0.94 : 1;
  const blur = kf(t, [73.12, 73.4], [0, 14]);
  return (
    <AbsoluteFill>
      <Fill color="#f6f6f8" />
      <AbsoluteFill style={{ filter: `blur(${blur}px)` }}>
        <div style={{ position: "absolute", left: bx - 330 * s, top: by - 60 * s, width: 900 * s, height: 400 * s, background: "#fff", borderRadius: 16 * s, boxShadow: "0 20px 60px rgba(0,0,0,0.12)" }} />
        <div
          style={{
            position: "absolute",
            left: bx - 175 * s,
            top: by - 32 * s,
            width: 350 * s,
            height: 64 * s,
            borderRadius: 8 * s,
            background: "linear-gradient(180deg, #9384e6, #7a6bd0)",
            color: "#fff",
            fontFamily: INTER,
            fontSize: 26 * s,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transform: `scale(${press})`,
          }}
        >
          Recreate
        </div>
        {t < 73.15 && <Cursor size={64 * Math.min(s, 3.4) * 0.6} style={{ left: cx, top: cy, transform: `scale(${press})` }} />}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const SCRIPT_TEXT: { h?: string; b?: [string, string][]; p?: string[] }[] = [
  { h: "SCRIPT 1" },
  { h: "SCRIPT BRIEF" },
  {
    b: [
      ["Target ICP", "Brenda - The Hopeful Patient"],
      ["Product Type", "Problem-Solution"],
      ["Primary Desire", "Freedom (from fear and embarrassment)"],
      ["Secondary Desire", "Likability (social approval)"],
      ["Sophistication Level", "High - tried everything, deeply skeptical"],
      ["Target Length", "30 seconds"],
      ["Target Word Count", "66 words"],
      ["Strategic Objective", "Hook test using seasonal urgency + internal solution positioning"],
      ["Hook Type", "Seasonal Direct Response"],
      ["Approach", "Hook → Problem agitation → Product intro with mechanism → Benefit → CTA"],
    ],
  },
  { h: "THE SCRIPT" },
  {
    p: [
      "Don't smell this winter.",
      "Bad breath, body odor, even intimate odor - it all comes from bacteria inside your gut.",
      "Scentless is an internal deodorant with chlorophyll, parsley, and mint that eliminates odor from within.",
      "One capsule daily. No reapplying. No masking.",
      "Just fresh from head to toe.",
      "Try Scentless risk-free at getscentless.com.",
    ],
  },
  { h: "SCRIPT 2" },
  { h: "SCRIPT BRIEF" },
  {
    b: [
      ["Target ICP", "Brenda - The Hopeful Patient"],
      ["Primary Desire", "Freedom (from social anxiety)"],
      ["Secondary Desire", "Comfort (confidence in daily life)"],
      ["Sophistication Level", "High"],
      ["Target Length", "45 seconds"],
      ["Target Word Count", "99 words"],
      ["Strategic Objective", "Educational authority angle - reveal hidden cause"],
      ["Hook Type", "Educational Authority"],
      ["Approach", "Hook → UMP reveal → Failed solutions → Product intro with UMS → CTA"],
    ],
  },
  { h: "THE SCRIPT" },
  {
    p: [
      "Three red flags your bad breath is actually internal halitosis.",
      "One - your tongue has a white coating no matter how much you brush.",
      "Two - people step back when you talk.",
      "Three - mints and mouthwash only work for like twenty minutes.",
      "Here's what your dentist won't tell you. The smell is coming from your gut, not your mouth.",
      "That's why Scentless works. It's chlorophyll, parsley, and mint that bind to odor-causing bacteria internally.",
      "One capsule daily eliminates bad breath, body odor, all of it.",
      "Go to getscentless.com.",
    ],
  },
  { h: "SCRIPT 3" },
  { h: "SCRIPT BRIEF" },
  {
    b: [
      ["Target ICP", "Brenda - The Hopeful Patient"],
      ["Primary Desire", "Freedom (from social anxiety)"],
      ["Secondary Desire", "Relationships (intimacy without fear)"],
      ["Sophistication Level", "High"],
      ["Target Length", "60 seconds"],
      ["Target Word Count", "132 words"],
      ["Strategic Objective", "Vulnerable personal discovery with transformation proof"],
      ["Hook Type", "Educational Authority"],
      ["Approach", "Hook → UMP reveal → Failed solutions → Product intro with UMS → CTA"],
    ],
  },
];

const ChatSidebar = () => (
  <div style={{ width: 300, borderRight: "1px solid #ececf0", padding: "18px 16px", fontSize: 15, color: "#444", flexShrink: 0, background: "#fbfbfc" }}>
    {["New chat", "Search chats", "Filter chats"].map((x) => (
      <div key={x} style={{ padding: "8px 6px" }}>{x}</div>
    ))}
    <div style={{ fontSize: 12, color: "#999", margin: "14px 6px 6px", letterSpacing: "0.05em" }}>SLACK CHATS</div>
    {["can you find me an ad from a Sc...", "can you please send a link to a f...", "Pick out the 10 BEST angles for ...", "Help me understand Real Simple...", "how is performance today"].map((x) => (
      <div key={x} style={{ padding: "6px", fontSize: 14 }}>{x}</div>
    ))}
    <div style={{ fontSize: 12, color: "#999", margin: "14px 6px 6px", letterSpacing: "0.05em" }}>MY CHATS</div>
    {["Ten Supplement Scripts", "Hook Build Plan", "Five Viral Ad Ideas This Week", "Scentless Top 10 TikTok Meta A...", "Iterative Optimization For Winni..."].map((x, i) => (
      <div key={x} style={{ padding: "6px", fontSize: 14, background: i === 0 ? "#ececf0" : undefined, borderRadius: 6 }}>{x}</div>
    ))}
  </div>
);

/** 1:13 — chat com os roteiros prontos rolando. */
export const Scripts: React.FC = () => {
  const t = useT(SCRIPTS[0]);
  const grow = kf(t, [73.35, 73.8, 74.1], [0.7, 0.86, 0.93], easeOut);
  const dive = kf(t, [74.1, 74.6], [0, 1], easeInOut);
  const s = grow + (1.75 - grow) * dive;
  const scroll = kf(t, [74.4, 78.3], [0, 1500], (x) => x);
  const purple = kf(t, [74.1, 74.5], [1, 0]);
  const rotY = kf(t, [74.2, 74.8, 76.5, 77.5], [0, -10, -8, -14], easeInOut);
  return (
    <AbsoluteFill>
      <Checker style={{ opacity: purple }} />
      <Fill color="#fff" style={{ opacity: 1 - purple }} />
      {/* sai do roxo do botão "Recreate": o mergulho termina e a janela aparece */}
      <AbsoluteFill style={{ background: "#7E6FD0", opacity: kf(t, [73.3, 73.42, 73.62], [1, 1, 0]), filter: "blur(10px)" }} />
      <AbsoluteFill style={{ perspective: 2400, opacity: kf(t, [73.42, 73.62], [0, 1]), filter: `blur(${kf(t, [73.42, 73.7], [10, 0])}px)` }}>
        <div style={{ position: "absolute", left: 960 - 900, top: 540 - 500, transformOrigin: `${900 + 300 * dive}px ${500 - 200 * dive}px`, transform: `translate(${-dive * 260}px, ${dive * 160}px) scale(${s}) rotateY(${rotY}deg)` }}>
          <Window w={1800} h={1000} radius={14}>
            <div style={{ width: 70, borderRight: "1px solid #ececf0", background: "#fafafb" }} />
            <ChatSidebar />
            <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
              <div style={{ padding: "14px 30px", fontSize: 14, color: "#555", borderBottom: "1px solid #f0f0f3", display: "flex", justifyContent: "space-between" }}>
                <span>Ten Supplement Scripts</span>
                <span>⇪ Share</span>
              </div>
              <div style={{ padding: "18px 90px", transform: `translateY(${-scroll}px)`, fontSize: 15, lineHeight: 1.55, color: "#2a2a30" }}>
                <div style={{ color: "#555", marginBottom: 16 }}>
                  Writing these for <b>Brenda - The Hopeful Patient</b> (chronic bad breath sufferer who&apos;s tried everything) hitting the <b>hope + relief</b> angle based on your top-performing seasonal campaigns and educational authority hooks.
                </div>
                {SCRIPT_TEXT.map((blk, i) => {
                  const appear = kf(t, [73.9 + i * 0.12, 74.3 + i * 0.12], [0, 1]);
                  return (
                    <div key={i} style={{ opacity: appear, marginBottom: blk.h ? 6 : 14 }}>
                      {blk.h && <div style={{ fontWeight: 700, fontSize: blk.h.startsWith("SCRIPT ") && blk.h.length < 10 ? 18 : 16, marginTop: blk.h.startsWith("SCRIPT ") && blk.h.length < 10 ? 18 : 6 }}>{blk.h}</div>}
                      {blk.b?.map(([k, v]) => (
                        <div key={k}>
                          <b>{k}:</b> {v}
                        </div>
                      ))}
                      {blk.p?.map((x) => (
                        <div key={x} style={{ marginBottom: 6 }}>{x}</div>
                      ))}
                    </div>
                  );
                })}
              </div>
              <div style={{ position: "absolute", left: 120, right: 120, bottom: 26, height: 54, borderRadius: 14, border: "1px solid #e6e6ea", background: "#fff" }} />
            </div>
          </Window>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

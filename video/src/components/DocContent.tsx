import React from "react";

// Texto transcrito dos documentos que aparecem no original (roteiro UGC, notas de
// produção e briefs "Ad N NEW"), para as telas não usarem linhas "fingidas".

export const SCRIPT_SECTIONS: [string, string, string?][] = [
  [
    "Concept Overview",
    "A relatable 'day in the life' showing the transformation from brain fog and lack of focus to peak productivity after discovering FlowState Focus. The tone is authentic, conversational, and solution-focused.",
  ],
  [
    "HOOK (0-3 seconds)",
    "“Okay, so I used to be that person who needed 3 coffees just to feel half-functional...”",
    "[Visual: Creator in cozy home office/bedroom, messy desk, looking tired, multiple coffee cups visible]",
  ],
  [
    "PROBLEM (3-10 seconds)",
    "“Like, I'd sit down to work and just... *stare* at my screen. My brain was literally foggy. I tried everything - more caffeine, nootropics that did nothing, even those sketchy Amazon supplements.”",
    "[Visual: Quick cuts of frustrated typing, scrolling phone mindlessly, closing laptop in frustration. Show relatable chaos - sticky notes everywhere, tangled chargers, etc.]",
  ],
  [
    "SOLUTION (10-18 seconds)",
    "“Then my friend who's literally a neuroscientist told me about FlowState. It's got lion's mane, L-theanine, and this thing called citicoline - basically the good stuff without the jitters or crash.”",
  ],
];

export const SCRIPT_META: [string, string][] = [
  ["Product", "FlowState Focus"],
  ["Format", "30-second UGC vertical video (9:16)"],
  ["Platform", "TikTok, Instagram Reels, YouTube Shorts"],
  ["Creator Type", "Female, 25-35, wellness/productivity niche"],
  ["Date", "January 03, 2026"],
];

export const PRODUCTION_NOTES = [
  "Keep lighting natural and soft - window light is perfect",
  "Audio is critical - use a lav mic or ensure phone mic is close and clear",
  "Shoot in 4K 30fps or 60fps for flexibility in editing",
  "Maintain eye contact with camera - speak directly to viewer",
  "Allow for natural pauses and 'umms' - authenticity > perfection",
  "Film 2-3 takes of each section for editing options",
  "Background should be lived-in but not cluttered",
  "Wardrobe: Casual, comfortable, relatable (hoodie, simple tee, etc.)",
];

export const SHOT_LIST: [string, string][] = [
  ["Wide: Creator at desk looking tired", "2-3s"],
  ["Close-up: Frustrated face, hand on forehead", "2s"],
  ["Medium: Showing coffee cups, messy workspace", "2s"],
  ["Close-up: Picking up FlowState bottle", "2s"],
  ["Insert: Taking capsules with water", "2s"],
  ["Medium: Creator typing confidently", "3s"],
  ["Close-up: Genuine smile while working", "2s"],
  ["Wide: Clean desk, productive energy", "3s"],
  ["Medium: Creator holding product, direct to camera", "4s"],
];

const BRIEFS: { lead: string; profile: string; angle: string }[] = [
  {
    lead: "Bloating is the norm, sugar cravings at 3pm, feeling heavy after every meal. They've tried probiotics that “never worked” and want something simple.",
    profile: "Woman in her 30s (Jess) Send Product",
    angle: "Responding to a comment from someone who says fiber “never works for her” - explaining that the fiber usually isn't the issue, the type is.",
  },
  {
    lead: "to “weird reason” education (butter → butyric acid) and they relate to modern-life causes (ultra-processed convenience food, stress, antibiotics, travel meals). They also likely have supplement fatigue (“expensive pee”) and want a mechanism that explains why their gut feels fragile.",
    profile: "Man in his 40s (Mike Hatak)",
    angle: "A curiosity hook using butter → butyric acid → butyrate to teach a simple mechanism: modern life starves bacteria → they chew the protective layer → lunch turns into 2pm bloat + 3pm fog/cravings, and Fuel fixes it with calm-first / feed-second.",
  },
  {
    lead: "not feeling clear, despite eating “fine” and trying common fixes.",
    profile: "Man in his 50s (Mike) Send Product",
    angle: "A doctor-scare moment reframed into a realization that chronic constipation and pressure aren't a mystery or a failure, they're the result of a fiber-starved gut that's lost its ability to move, solved by feeding the system properly.",
  },
];

const CREATOR_NOTES =
  "Please watch the reference closely, as we need you to film in the exact same conditions. Make sure to shoot indoors - ideally in your living room or home office - with good lighting. Film in third-person view, showing only the upper half of your body while you're seated.";
const EDITOR_NOTES =
  "The editing should closely match the reference. We need to use the exact same shot types throughout the video. For example, if the reference shows a motion graphic shot from Envato at a certain moment, we need to replicate that and keep the same balance of Envato shots, motion graphic shots, and content shoot shots. You'll also notice some shots are sped up in the reference to create a faster-paced effect - please ensure we replicate that as well for consistency.";

/** Corpo de um brief "Ad N NEW" (perfil, ângulo, notas). */
export const BriefBody: React.FC<{ n: number; fontSize: number; color?: string }> = ({ n, fontSize, color = "#3a3a42" }) => {
  const b = BRIEFS[(n - 1) % BRIEFS.length];
  const p: React.CSSProperties = { margin: `0 0 ${fontSize * 0.8}px`, lineHeight: 1.3 };
  return (
    <div style={{ fontSize, color }}>
      <p style={p}>{b.lead}</p>
      <p style={p}>Creator profile: {b.profile}</p>
      <p style={p}>Angle/Premise: {b.angle}</p>
      <p style={p}>Creator Notes: {CREATOR_NOTES}</p>
      <p style={p}>Editor Notes: {EDITOR_NOTES}</p>
      <p style={{ ...p, marginBottom: 0 }}>Funnel Position: MOF</p>
    </div>
  );
};

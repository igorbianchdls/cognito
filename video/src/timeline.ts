// Todos os tempos estão em segundos do vídeo ORIGINAL (1:41, 30 fps).
// A composição Full desenha a linha do tempo inteira; a Main junta só os
// trechos animados (KEEP_RANGES), pulando o talking head.
export const FPS = 30;
export const ORIGINAL_DURATION = 101.376;

export const f = (sec: number) => Math.round(sec * FPS);

export const KEEP_RANGES: [number, number][] = [
  [2.0, 3.5333],
  [7.9, 15.8],
  [16.4, ORIGINAL_DURATION],
];

export const MAIN_DURATION_FRAMES = KEEP_RANGES.reduce(
  (acc, [a, b]) => acc + (f(b) - f(a)),
  0,
);

export type Caption = [start: number, end: number, text: string];

// Início e fim medidos quadro a quadro no original (correlação do texto renderizado).
export const CAPTIONS: Caption[] = [
  [0.100, 3.033, "Today I'm proud to introduce Parker"],
  [3.033, 5.533, "the world's first AI Creative director"],
  [5.533, 7.900, "that makes better ads than any human."],
  [7.900, 10.100, "Over 100 of the world's fastest"],
  [10.100, 11.700, "growing companies like"],
  [11.700, 15.800, "Gruns, Lume and Legends.com use Parker already."],
  [15.800, 17.233, "So let's see Parker in action."],
  [17.233, 19.133, "Let's say you're a supplement brand"],
  [19.133, 21.500, "that wants to make 10 viral ads."],
  [21.500, 24.033, "Right now, it takes hundreds of hours of research"],
  [24.033, 26.700, "and writing to make one viral ad."],
  [26.700, 29.200, "Parker does this for you."],
  [29.200, 30.867, "Parker connects to your reviews,"],
  [30.867, 33.367, "ad account comments and even TikTok"],
  [33.367, 34.600, "we'll communicate with Parker"],
  [34.600, 36.533, "just like we would a real employee."],
  [36.533, 37.233, "Hey Parker,"],
  [37.233, 38.500, "what are 5 viral ads"],
  [38.500, 39.967, "I could make this week?"],
  [41.200, 42.700, "In a few minutes, he returns"],
  [42.700, 45.500, "5 concepts, each with a persona, audience"],
  [45.500, 47.700, "and full brief ready to go into production."],
  [48.367, 49.533, "Parker has been trained"],
  [49.533, 51.833, "on thousands of winning ads,"],
  [51.833, 55.967, "so he understands how to build ads that actually sell."],
  [55.967, 58.967, "But writing high converting scripts is just the start."],
  [58.967, 61.833, "Parker also has an autonomous research mode."],
  [62.600, 65.467, "While you sleep, he scrolls on TikTok and saves ads"],
  [65.467, 67.633, "he thinks you should copy."],
  [67.633, 70.567, "This week, he found multiple viral TikToks"],
  [70.567, 72.833, "and saved them for you to review."],
  [73.000, 74.333, "In one click"],
  [74.333, 76.467, "Parker can turn them into ready to shoot scripts"],
  [76.467, 78.133, "that your team can take to the finish line."],
  [78.333, 80.067, "Before Parker, a creative team of 3"],
  [80.067, 81.967, "could make 10 viral ads a week."],
  [81.967, 84.167, "With Parker, a creative team of 3 can make"],
  [84.167, 85.633, "100 viral ads a week."],
  [85.633, 88.100, "To celebrate the launch, we’re giving away a mega spreadsheet"],
  [88.100, 90.433, "of over 100 AI prompt engineers"],
  [90.433, 92.767, "who are trained in AI ad making."],
  [92.767, 96.467, "The spreadsheet has their information and portfolio."],
  [96.467, 98.667, "If you want it, retweet and comment “Parker”"],
  [98.667, 99.800, "and I'll send you the link"],
];

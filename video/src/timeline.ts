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

export const CAPTIONS: Caption[] = [
  [0.0, 3.0, "Today I'm proud to introduce Parker"],
  [3.0, 5.4, "the world's first AI Creative director"],
  [5.4, 7.9, "that makes better ads than any human."],
  [7.9, 10.1, "Over 100 of the world's fastest"],
  [10.1, 11.4, "growing companies like"],
  [11.4, 15.8, "Gruns, Lume and Legends.com use Parker already."],
  [15.8, 17.3, "So let's see Parker in action."],
  [17.3, 19.1, "Let's say you're a supplement brand"],
  [19.1, 21.5, "that wants to make 10 viral ads."],
  [21.5, 24.0, "Right now, it takes hundreds of hours of research"],
  [24.0, 26.7, "and writing to make one viral ad."],
  [26.7, 29.0, "Parker does this for you."],
  [29.0, 30.8, "Parker connects to your reviews,"],
  [30.8, 33.5, "ad account comments and even TikTok"],
  [33.5, 34.6, "we'll communicate with Parker"],
  [34.6, 36.5, "just like we would a real employee."],
  [36.5, 37.2, "Hey Parker,"],
  [37.2, 38.5, "what are 5 viral ads"],
  [38.5, 40.0, "I could make this week?"],
  [41.2, 42.7, "In a few minutes, he returns"],
  [42.7, 45.5, "5 concepts, each with a persona, audience"],
  [45.5, 47.7, "and full brief ready to go into production."],
  [48.3, 49.6, "Parker has been trained"],
  [49.6, 52.1, "on thousands of winning ads,"],
  [52.1, 55.9, "so he understands how to build ads that actually sell."],
  [55.9, 59.0, "But writing high converting scripts is just the start."],
  [59.0, 61.8, "Parker also has an autonomous research mode."],
  [62.3, 65.4, "While you sleep, he scrolls on TikTok and saves ads"],
  [65.4, 67.6, "he thinks you should copy."],
  [67.6, 70.5, "This week, he found multiple viral TikToks"],
  [70.5, 72.9, "and saved them for you to review."],
  [72.9, 74.4, "In one click"],
  [74.4, 76.4, "Parker can turn them into ready to shoot scripts"],
  [76.4, 78.2, "that your team can take to the finish line."],
  [78.3, 80.0, "Before Parker, a creative team of 3"],
  [80.0, 81.9, "could make 10 viral ads a week."],
  [81.9, 83.7, "With Parker, a creative team of 3 can make"],
  [83.7, 85.5, "100 viral ads a week."],
  [85.5, 87.6, "To celebrate the launch, we’re giving away a mega spreadsheet"],
  [87.6, 90.7, "of over 100 AI prompt engineers"],
  [90.7, 92.9, "who are trained in AI ad making."],
  [92.9, 96.4, "The spreadsheet has their information and portfolio."],
  [96.4, 98.6, "If you want it, retweet and comment “Parker”"],
  [98.6, 99.9, "and I'll send you the link"],
];

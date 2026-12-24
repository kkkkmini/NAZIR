export const nazirPoster = "/IMG_4489.jpeg";

export interface ProgrammeSlide {
  src: string;
  alt: string;
  width: number;
  height: number;
}

// Web originals from https://www.nazir.cloud/about/greeting.
export const directorLetter: ProgrammeSlide[] = [
  { src: "/nazir/about-letter-1.webp", alt: "리더의 편지 1장 — 사명을 지닌 모든 분들께" },
  { src: "/nazir/about-letter-2.webp", alt: "리더의 편지 2장 — 사명을 찾는 길에는 많은 수고와 어려움이 따르는 것 같습니다" },
].map((slide) => ({ ...slide, width: 1268, height: 1691 }));

// Web originals from https://www.nazir.cloud/about/praysound.
export const praysoundSlides: ProgrammeSlide[] = [
  "Praysound 이야기 1 — What is 'Pray Sound'?",
  "Praysound 이야기 2",
  "Praysound 이야기 3 — How did Pray Sound begin?",
  "Praysound 이야기 4",
  "Praysound 이야기 5",
  "Praysound 이야기 6",
  "Praysound 이야기 7",
].map((alt, index) => ({
  src: `/nazir/about-praysound-${index + 1}.webp`,
  alt,
  width: 1268,
  height: 1585,
}));

// Add the approved portrait path using the cast entry's id.
export const castPortraits: Partial<Record<string, string>> = {
  aaron: "/nazir/cast/aaron.webp",
  chunsik: "/nazir/cast/chunsik.webp",
  eric: "/nazir/cast/eric.webp",
  paul: "/nazir/cast/paul.webp",
  hannah: "/nazir/cast/hannah.webp",
  nana: "/nazir/cast/nana.webp",
};

export const castPortraitPlaceholder = "/nazir/cast-lighting-preview.webp";

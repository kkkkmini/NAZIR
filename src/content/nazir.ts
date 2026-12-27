/**
 * 뮤지컬 〈나지르〉 공연 소개 콘텐츠 — A1 랜딩 전용 임시 정적 콘텐츠.
 *
 * - 공연 사실(장르·제작·기간·시간·관람 연령·관람 안내)은 Track B 정본 d6db598(사용자 확정 2026-12-02)을 따른다.
 * - 확정된 값만 넣는다. 확정되지 않은 값은 `null`로 두고 화면은 "추후 공개"로 표시한다.
 * - 공연 콘텐츠의 저장 위치와 응답 구조는 개발팀 확인 사항이다(docs/design/01_IA.md R-D).
 *   API가 정해지면 이 파일은 그 응답으로 대체한다.
 * - 공연장 정보는 src/content/venue.ts에서 관리한다.
 * - 판매 상태·가격은 여기에 두지 않는다. 서버가 계산해 제공해야 한다(R-E).
 */

import { luminaArtHall } from "./venue";
import { nazirPoster } from "./nazir-assets";
import { NAZIR_AGE_RATING } from "@/shared/launch-policy";

export interface CreditEntry {
  role: string;
  name: string;
}

interface CastEntry extends CreditEntry {
  id: string;
}

export interface ShowContent {
  /** 공연명 (확정: 뮤지컬 〈나지르〉) */
  title: string;
  /** 영문 표기 (서비스명 NAZIR) */
  titleLatin: string;
  genre: string;
  tagline: string | null;
  posterUrl: string | null;
  /** 히어로 키 비주얼(가로형). 제작 예정. 없으면 타이틀 카드로 표시한다. */
  keyVisualUrl: string | null;
  /** 공연장 표시명 (확정: src/content/venue.ts) */
  venue: string | null;
  period: string | null;
  runningTime: string | null;
  ageRating: string | null;
  synopsis: string[] | null;
  description: string[] | null;
  /** 제작사 */
  producer: string | null;
  /** 공연 시간(분, 인터미션 포함) — 확인서의 종료 예정 시각 계산용 */
  runtimeMinutes: number | null;
  /** 객석 입장 시작(공연 시작 N분 전) */
  admissionMinutesBefore: number | null;
  /** 온라인 예매 마감(공연 시작 N분 전). 실제 마감 판단은 서버가 한다(표시용). */
  onlineCutoffMinutesBefore: number | null;
  /** 확정된 관람 안내(Track B VISITOR_AND_CONFIRMATION_COPY의 "확정" 항목만). 제안 단계 항목은 넣지 않는다. */
  visitorNotes: string[];
  /** 작품 전체 출연진. 회차별 캐스팅은 표시하지 않는다(D3). */
  cast: CastEntry[] | null;
  creatives: CreditEntry[] | null;
}

export const nazir: ShowContent = {
  title: "나지르",
  titleLatin: "NAZIR",
  genre: "창작 뮤지컬",
  tagline: "실패로 신앙을 잃은 청년이, 버린 노래를 통해 하나님의 뜻과 자신의 사명을 다시 발견한다.",
  posterUrl: nazirPoster,
  keyVisualUrl: null,
  venue: luminaArtHall.name,
  period: "2027. 2. 12 – 2. 14",
  runningTime: "110분 (인터미션 10분 포함)",
  ageRating: NAZIR_AGE_RATING,
  producer: "PRAY SOUND",
  runtimeMinutes: 110,
  admissionMinutesBefore: 30,
  onlineCutoffMinutesBefore: 15,
  visitorNotes: [
    "전석 지정좌석입니다.",
    "객석 입장은 공연 시작 30분 전부터 가능합니다.",
    "공연 시작 후에는 지정된 시점(1막 시작 후 약 5분·10분, 2막 시작 후 약 5분)에 안내원의 안내에 따라 입장할 수 있습니다. 시각은 공연 진행에 따라 달라질 수 있습니다.",
    "공연 중 촬영·녹음은 전면 금지됩니다.",
    "물품·음식물은 반입할 수 없습니다. 세부 범위는 현장에서 안내합니다.",
    "공연장 주차가 어려우니 대중교통을 이용해 주세요.",
  ],
  // https://www.nazir.cloud/about/work
  synopsis: [
    "신앙과 재능 모두 완벽한 청년 “아론”은 평생의 목표였던 오디션에서 탈락하며 삶과 믿음이 동시에 무너진다. 방황 끝에 세상과 타협하며 자신을 잃어가던 그는, 오디션을 위해 만들었다가 실패 이후 버렸던 자신의 노래가 누군가의 인생을 변화시켰다는 사실을 알게 된다. 그 경험을 통해 아론은 성공이 아닌 ‘쓰임’이 하나님의 뜻일 수 있음을 깨닫는다.",
  ],
  description: null,
  // https://www.nazir.cloud/people?tab=배우
  cast: [
    { id: "aaron", role: "아론", name: "김수" },
    { id: "chunsik", role: "춘식", name: "정은수" },
    { id: "hannah", role: "한나", name: "정주은" },
    { id: "eric", role: "에릭", name: "권도원" },
    { id: "nana", role: "나나", name: "정영인" },
    { id: "paul", role: "폴", name: "신현택" },
    { id: "kai", role: "카이", name: "성현수" },
    { id: "lucy", role: "루시", name: "양다인" },
    { id: "dera", role: "데라", name: "박주은" },
    { id: "demon", role: "데몬", name: "박승주" },
    { id: "adi", role: "아디", name: "임현민" },
    { id: "rai", role: "라이", name: "정하영" },
    { id: "sera", role: "세라", name: "추서연" },
    { id: "john", role: "존", name: "장지훈" },
    { id: "ensemble-1", role: "앙상블1", name: "고은수" },
    { id: "ensemble-4", role: "앙상블4", name: "오예현" },
    { id: "ensemble-7", role: "앙상블7", name: "진예빈" },
    { id: "ensemble-3", role: "앙상블3", name: "예재빈" },
    { id: "ensemble-5", role: "앙상블5", name: "정수지" },
    { id: "ensemble-6", role: "앙상블6", name: "정인준" },
    { id: "ensemble-2", role: "앙상블2", name: "박하연" },
  ],
  // https://www.nazir.cloud/people (헤더진 · 팀장진)
  creatives: [
    { role: "총괄/음악감독/각본", name: "정은수" },
    { role: "연출", name: "권도원" },
    { role: "기획대표", name: "전한희" },
    { role: "무대감독", name: "김예령" },
    { role: "안무팀장/신앙팀장", name: "이하늘" },
    { role: "안무팀장", name: "박명인" },
    { role: "미디어팀장", name: "김수연" },
    { role: "디자인팀장", name: "정은민" },
    { role: "홍보팀장", name: "홍빛" },
    { role: "의소품팀장", name: "김가은" },
    { role: "음향감독", name: "김시온" },
    { role: "조명감독", name: "박주은" },
    { role: "조연출", name: "전지우" },
  ],
};

// 사업자 정보는 src/components/site/business-info.ts(BUSINESS_INFO) 하나만 쓴다(통합 2단계).

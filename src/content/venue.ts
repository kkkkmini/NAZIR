/**
 * 공연장 메타데이터 — 프런트 콘텐츠 데이터(확정 2026-11-24, 사용자 제공).
 * - 공개 API의 공연장 정보(ApiVenue: name·address·timezone, src/server/api-contract/catalog.ts)가 연결되면
 *   API 값으로 대체한다. 지금은 API가 제공하는 것처럼 가장하지 않는다.
 * - 주소: Track B 정본(show.actual-draft.json, d6db598, 사용자 확정 2026-12-02). 연락처·시설 정보는 미확정이라 넣지 않는다.
 */
export interface VenueContent {
  /** 현재 공연장명 */
  name: string;
  nameLatin: string;
  /** 지역(시 단위) */
  city: string;
  address: string | null;
  timezone: string;
  /** 내부 참고용. 화면에 표시하지 않는다. */
  formerNames: string[];
  /** 좌석 안내 이미지(디자인 참고 자료, docs/design/reference). 판매 좌석·좌석 ID의 근거가 아니다. */
  seatGuideReference: string;
}

export const luminaArtHall: VenueContent = {
  name: "루미나아트홀",
  nameLatin: "Lumina Art Hall",
  city: "서울",
  address: "서울 종로구 대학로8가길 52, 3층",
  timezone: "Asia/Seoul",
  formerNames: ["시온아트홀"],
  seatGuideReference: "docs/design/reference/lumina-art-hall-seat-guide.jpg",
};

// 공연장 안내와 발송용 문자에서 동일한 주차 문구를 사용한다.
export const venueParking = "한국방송통신대학교 유료 주차장 이용이 가능하나, 주차 공간이 한정되어 있어 대중교통 이용을 권장합니다.";
export const venueTransit = "지하철 4호선 혜화역 1번 출구";
export const venueDirectionsUrl = "https://nazirticket.com/#directions";
// Verified against the venue's place listings on 2026-12-30.
export const venueMapLinks = {
  naver: "https://map.naver.com/p/entry/place/1491198750",
  kakao: "https://map.kakao.com/link/map/894772493",
};
export function mapLinksForVenue(name: string) {
  if (name === luminaArtHall.name) return venueMapLinks;
  const query = encodeURIComponent(name);
  return {
    naver: "https://map.naver.com/p/search/" + query,
    kakao: "https://map.kakao.com/link/search/" + query,
  };
}

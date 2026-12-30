import { expect, it } from "vitest";
import { luminaArtHall, mapLinksForVenue } from "@/content/venue";

it("links Lumina Art Hall to verified unique Naver and Kakao place IDs", () => {
  expect(mapLinksForVenue(luminaArtHall.name)).toEqual({
    naver: "https://map.naver.com/p/entry/place/1491198750",
    kakao: "https://map.kakao.com/link/map/894772493",
  });
});
it("uses only a venue name in fallback searches", () => {
  const encoded = encodeURIComponent("다른 공연장");
  expect(mapLinksForVenue("다른 공연장")).toEqual({
    naver: "https://map.naver.com/p/search/" + encoded,
    kakao: "https://map.kakao.com/link/search/" + encoded,
  });
});

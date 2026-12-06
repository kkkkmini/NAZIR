import "server-only";
import { appCatalogDeps } from "./app-deps";
import { getPublicShow, type PublicShowDetail } from "./public-catalog";

/**
 * 관객 예매 화면(A1·A3-1·A3-3)이 쓰는 "현재 공연" — 백엔드 page-data.ts `loadHome`과 같은 규칙(U1):
 * PUBLISHED 공연이 정확히 1개면 그 공연. 화면은 자기 사이트의 HTTP API를 부르지 않고 같은 서비스를 직접 쓴다.
 *
 * 데이터 출처(DB/fixture/없음)는 catalog-source.ts가 정한다. 이 함수는 출처가 "db"일 때만 부른다.
 * - "none" / "multiple": PUBLISHED 공연 0개 / 2개 이상. 단일 공연 화면이라 임의로 하나를 고르지 않는다.
 * - DB 오류는 삼키지 않고 던진다(페이지의 오류 처리로 간다). 빈 결과로 바꾸지 않는다.
 *
 * 성능(A-1 성능 작업, 2026-12-04): 예전에는 listPublicShows(공연마다 회차·좌석 전체를 읽어 요약을 만든 뒤 버림)
 * → DB 시각 → getPublicShow를 차례로 불러 DB 왕복이 순차 7회였다. 이제 PUBLISHED 공연 ID·slug(최대 2개)와 DB 시각을
 * 병렬로 읽고(왕복 1회 분량) getPublicShow만 부른다. 판정 규칙(정확히 1개)과 반환값은 같다.
 */
export type CurrentShowResult =
  | { kind: "none" }
  | { kind: "multiple" }
  | { kind: "show"; show: PublicShowDetail };

export type CurrentShowRef = { kind: "none" } | { kind: "multiple" } | { kind: "show"; id: string; slug: string; now: Date };

/** 현재 공연 판정과 DB 시각만(회차·좌석 없이). 좌석 화면처럼 공연 상세가 필요 없는 곳에서 쓴다. */
export async function loadCurrentShowRef(): Promise<CurrentShowRef> {
  const { db, clock } = appCatalogDeps();
  const [shows, now] = await Promise.all([
    db.show.findMany({ where: { status: "PUBLISHED" }, select: { id: true, slug: true }, orderBy: [{ title: "asc" }, { id: "asc" }], take: 2 }),
    clock.now(),
  ]);
  if (shows.length === 0) return { kind: "none" };
  if (shows.length > 1) return { kind: "multiple" };
  return { kind: "show", id: shows[0].id, slug: shows[0].slug, now };
}

export async function loadCurrentShow(): Promise<CurrentShowResult> {
  const ref = await loadCurrentShowRef();
  if (ref.kind !== "show") return ref;
  const show = await getPublicShow(appCatalogDeps().db, { id: ref.id }, ref.now);
  return show ? { kind: "show", show } : { kind: "none" };
}

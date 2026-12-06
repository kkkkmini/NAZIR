"use client";

/**
 * 인증 전 "희망 좌석"(본인인증 순서 개선, 2026-12-04).
 * - 본인인증 전에 고른 좌석은 이 브라우저 탭(sessionStorage)에만 기억한다. 서버 점유·주문이 아니다.
 * - 인증 후 좌석 화면으로 돌아오면 같은 회차일 때만 복원하고, 최신 서버 좌석 상태·가격으로 다시 확인한다.
 * - 실제 확보는 사용자가 "좌석 확보"를 누를 때 POST /orders(서버 원자적 검증)로만 일어난다. 7분은 그때부터다.
 * - 개인정보·인증 정보는 담지 않는다(좌석 ID·표시용 이름·가격만). 30분이 지나면 버린다.
 */
const KEY = "nazir.booking.wishSeats";
const MAX_AGE_MS = 30 * 60 * 1000;

export type WishSeat = { id: string; label: string; price: number };
type Stored = { sessionId: string; seats: WishSeat[]; savedAt: number; key: string };

export function saveWishSeats(sessionId: string, seats: WishSeat[]) {
  try {
    // key: 인증 후 자동 확보(POST /orders)의 Idempotency-Key. 새로고침·중복 복귀에도 같은 주문 1건만 생긴다.
    sessionStorage.setItem(KEY, JSON.stringify({ sessionId, seats: seats.slice(0, 10), savedAt: Date.now(), key: crypto.randomUUID() } satisfies Stored));
  } catch {}
}

/** 읽기만 한다(개발 모드 effect 재실행에도 안전). 좌석 확보를 요청할 때 clearWishSeats로 지운다. 다른 회차·만료·형식 오류면 null. */
export function takeWishSeats(sessionId: string): WishSeat[] | null {
  return readWish(sessionId)?.seats ?? null;
}

/** 희망 좌석과 그 자동 확보용 Idempotency-Key. 지우지 않는다(주문 생성 성공 후 clearWishSeats). */
export function readWish(sessionId: string): { seats: WishSeat[]; key: string } | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Stored>;
    if (v.sessionId !== sessionId || typeof v.savedAt !== "number" || Date.now() - v.savedAt > MAX_AGE_MS || !Array.isArray(v.seats)) return null;
    const seats = v.seats.filter((s): s is WishSeat => typeof s?.id === "string" && typeof s?.label === "string" && typeof s?.price === "number").slice(0, 10);
    let key = typeof v.key === "string" && /^[0-9a-f-]{36}$/.test(v.key) ? v.key : null;
    if (!key) {
      // 예전 형식(키 없음): 한 번 만든 키를 저장해 둔다. 읽을 때마다 새 키를 쓰면 재시도가 새 주문 요청이 된다.
      key = crypto.randomUUID();
      sessionStorage.setItem(KEY, JSON.stringify({ ...v, key }));
    }
    return { seats, key };
  } catch {
    return null;
  }
}

export function clearWishSeats() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

export function hasWishSeats(): boolean {
  try {
    return Boolean(sessionStorage.getItem(KEY));
  } catch {
    return false;
  }
}

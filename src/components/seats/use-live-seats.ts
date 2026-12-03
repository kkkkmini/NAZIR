"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiSessionSeats, ApiSessionStatus } from "@/server/api-contract/catalog";
import { toSeatView } from "@/server/seats/seat-adapter";
import { bindLayout, type BoundCell } from "./venue/venue-layout";

/**
 * A3-3 좌석 상태 실시간 갱신 — C 운영 정책 Q-031(2026-11-30 승인).
 * - 공개 좌석 API(GET /api/v1/sessions/{id}/seats, no-store)를 5초마다 다시 읽는다. 화면에 다시 돌아오면 즉시 읽는다.
 * - 탭이 숨겨져 있으면(백그라운드) 요청하지 않는다. 요청은 동시에 하나만(겹치지 않음), 응답이 늦으면 다음 주기를 미룬다.
 * - 실패(네트워크·5xx)는 지수 백오프(최대 60초), 429는 Retry-After를 따른다. 실패해도 마지막으로 받은 좌석 상태를 유지한다.
 * - 새 응답도 배치도 연결 검사(bindLayout)를 다시 통과해야 반영한다. 버전이 바뀌거나 키가 어긋나면 fail-closed(선택 중지).
 * - 이 갱신은 표시용이다. 좌석 확보의 유일한 근거는 POST /orders의 서버 원자적 검증이다.
 *
 * 부하(Track F 정책 catalog.seats.ip = IP당 60초 300회): 탭 하나가 분당 최대 12회. 같은 IP(공용 Wi-Fi 등)에서 약 25개
 * 탭이 동시에 열려 있으면 한도에 닿을 수 있다 — 429 시 Retry-After로 물러난다(F에 기록).
 */
export const SEAT_REFRESH_MS = 5_000;
const MAX_BACKOFF_MS = 60_000;

export type LiveSeatsState = {
  cells: BoundCell[];
  /** 마지막으로 성공한 갱신 시각(ms). null = 아직 페이지 첫 응답 상태(서버 렌더 시각과 맞추지 않는다 — hydration). */
  updatedAt: number | null;
  /** 회차 판매 상태(서버 계산). ON_SALE이 아니면 선택을 막는다. */
  sessionStatus: ApiSessionStatus;
  sellable: boolean;
  /** 연속 실패 중이면 원인. null = 정상. */
  problem: null | "network" | "rate-limited";
  /** 배치도 연결 실패(버전 변경·키 불일치) — 이후 선택 불가. */
  layoutError: string | null;
};

export function useLiveSeats(sessionId: string, version: string, initial: BoundCell[], enabled: boolean, onUpdate?: (cells: BoundCell[]) => void) {
  const onUpdateRef = useRef(onUpdate);
  useEffect(() => {
    onUpdateRef.current = onUpdate;
  });
  const [state, setState] = useState<LiveSeatsState>(() => ({ cells: initial, updatedAt: null, sessionStatus: "ON_SALE", sellable: true, problem: null, layoutError: null }));
  const inFlight = useRef<AbortController | null>(null);
  const timer = useRef<number | null>(null);
  const failures = useRef(0);
  const stopped = useRef(false);

  const refresh = useCallback(async (): Promise<number> => {
    if (inFlight.current) return SEAT_REFRESH_MS; // 겹치는 요청 방지
    const ac = new AbortController();
    inFlight.current = ac;
    try {
      const res = await fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/seats`, { cache: "no-store", credentials: "same-origin", signal: ac.signal });
      if (res.status === 429) {
        const ra = Number(res.headers.get("retry-after"));
        failures.current++;
        setState((s) => ({ ...s, problem: "rate-limited" }));
        return Math.min(MAX_BACKOFF_MS, Number.isFinite(ra) && ra > 0 ? ra * 1000 : SEAT_REFRESH_MS * 2 ** failures.current);
      }
      if (res.status === 404) {
        // 회차가 더 이상 공개 판매 대상이 아니다.
        setState((s) => ({ ...s, sellable: false, sessionStatus: "UNAVAILABLE", problem: null }));
        return SEAT_REFRESH_MS * 6;
      }
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as ApiSessionSeats;
      failures.current = 0;
      const bound = bindLayout(body.seatMap?.version ?? null, body.seats.map(toSeatView));
      if (body.seatMap?.version !== version || !bound.ok) {
        setState((s) => ({ ...s, layoutError: bound.ok ? "VERSION_CHANGED" : bound.reason, problem: null }));
        return SEAT_REFRESH_MS;
      }
      setState({ cells: bound.cells, updatedAt: Date.now(), sessionStatus: body.session.status, sellable: body.session.sellable, problem: null, layoutError: null });
      onUpdateRef.current?.(bound.cells);
      return SEAT_REFRESH_MS;
    } catch (e) {
      if (ac.signal.aborted) return SEAT_REFRESH_MS;
      failures.current++;
      setState((s) => ({ ...s, problem: "network" }));
      void e;
      return Math.min(MAX_BACKOFF_MS, SEAT_REFRESH_MS * 2 ** failures.current);
    } finally {
      if (inFlight.current === ac) inFlight.current = null;
    }
  }, [sessionId, version]);

  useEffect(() => {
    if (!enabled) return;
    stopped.current = false;
    const clear = () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    };
    const schedule = (ms: number) => {
      clear();
      if (stopped.current || document.visibilityState === "hidden") return;
      timer.current = window.setTimeout(async () => {
        const next = await refresh();
        schedule(next);
      }, ms);
    };
    const onVisible = async () => {
      if (document.visibilityState === "hidden") {
        clear();
        inFlight.current?.abort();
        return;
      }
      clear();
      schedule(await refresh()); // 화면 복귀 즉시
    };
    schedule(SEAT_REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      stopped.current = true;
      clear();
      inFlight.current?.abort();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [enabled, refresh]);

  /** 확보 실패 직후 등 즉시 다시 읽기. */
  const refreshNow = useCallback(() => void refresh(), [refresh]);
  return { ...state, refreshNow };
}

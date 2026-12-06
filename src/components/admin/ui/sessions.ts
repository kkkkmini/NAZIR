"use client";

import { useMemo } from "react";
import { useAdminApi } from "../api/context";
import type { CatalogSession, CatalogShow } from "../api/types";
import { formatSessionShort } from "../model/format";
import { useAsync } from "./hooks";

export interface SessionEntry extends CatalogSession {
  show: CatalogShow;
  /** "2/12(금) 16:00" */
  short: string;
  /** 공연 안에서의 회차 순번(1부터, 시작 시각 순) */
  index: number;
}

/**
 * 공연·회차 목록(공개 카탈로그 기준 — 관리자 전용 목록 API가 없다, BE-01). 회차 ID를 사람이 읽는 시각으로 바꾸는 데 쓴다.
 * 좌석 수는 서버가 조회 시점에 계산한 정확한 값이다(목록 일부로 추정하지 않음).
 */
export function useSessionDirectory() {
  const api = useAdminApi();
  const state = useAsync(async () => {
    const shows = await api.shows();
    const out: SessionEntry[] = [];
    for (const show of shows.items) {
      const sessions = await api.showSessions(show.id);
      [...sessions.items]
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .forEach((s, i) => out.push({ ...s, show, short: formatSessionShort(s.startsAt), index: i + 1 }));
    }
    return out;
  }, [api]);
  const byId = useMemo(() => new Map((state.data ?? []).map((s) => [s.id, s])), [state.data]);
  return { ...state, sessions: state.data ?? [], byId };
}

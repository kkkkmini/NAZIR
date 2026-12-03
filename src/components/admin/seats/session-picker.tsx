"use client";

import { useState } from "react";
import { adminApi } from "../api/endpoints";
import type { CatalogSession } from "../api/types";
import { formatSessionTime } from "../model/format";
import { SALES_STATUS, labelOf } from "../model/labels";
import { useAsync } from "../ui/hooks";
import { ErrorState } from "../ui/primitives";

/**
 * 공연 → 회차 선택. 관리자 전용 공연·회차 목록 API가 없어 공개 카탈로그(PUBLISHED·CLOSED 공연)를 사용한다.
 * 비공개(DRAFT) 공연의 회차는 여기 나타나지 않으며, 회차 ID를 직접 입력해 조회할 수 있다(Track F 보완 요청 BE-01).
 */
export function SessionPicker({ value, onChange }: { value: string | null; onChange: (sessionId: string) => void }) {
  const shows = useAsync(() => adminApi().shows(), []);
  const [picked, setShowId] = useState<string>("");
  // 선택 전에는 첫 공연을 기본값으로 본다(파생 값 — 효과에서 상태를 바꾸지 않는다).
  const showId = picked || shows.data?.items[0]?.id || "";
  const sessions = useAsync(() => (showId ? adminApi().showSessions(showId) : Promise.resolve({ items: [] as CatalogSession[] })), [showId]);

  if (shows.status === "error") return <ErrorState error={shows.error} onRetry={shows.reload} title="공연 목록을 불러오지 못했습니다" />;
  return (
    <div className="adm-filters" style={{ borderRadius: "var(--adm-radius)", borderBottom: "1px solid var(--adm-line)", marginBottom: 16 }}>
      <label className="adm-filter">
        <span>공연</span>
        <select className="adm-select" value={showId} onChange={(e) => setShowId(e.target.value)} disabled={!shows.data}>
          {!shows.data && <option>불러오는 중…</option>}
          {shows.data?.items.length === 0 && <option value="">공개 공연 없음</option>}
          {shows.data?.items.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
              {s.status === "CLOSED" ? " (종료)" : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="adm-filter">
        <span>회차</span>
        <select className="adm-select" value={value ?? ""} onChange={(e) => e.target.value && onChange(e.target.value)} disabled={!sessions.data || sessions.data.items.length === 0}>
          <option value="">{sessions.status === "loading" ? "불러오는 중…" : "회차 선택"}</option>
          {sessions.data?.items.map((s) => (
            <option key={s.id} value={s.id}>
              {formatSessionTime(s.startsAt)} · {labelOf(SALES_STATUS, s.status).label} · 잔여 {s.seats.available}/{s.seats.total}
            </option>
          ))}
        </select>
      </label>
      {sessions.status === "error" && <span style={{ color: "var(--adm-red-fg)", fontSize: 12.5, alignSelf: "center" }}>회차를 불러오지 못했습니다.</span>}
      <DirectSessionInput onSubmit={onChange} />
    </div>
  );
}

function DirectSessionInput({ onSubmit }: { onSubmit: (id: string) => void }) {
  const [v, setV] = useState("");
  const ok = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim());
  return (
    <form
      className="adm-filter"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSubmit(v.trim().toLowerCase());
      }}
    >
      <span>회차 ID 직접 입력</span>
      <span style={{ display: "flex", gap: 6 }}>
        <input className="adm-input mono" style={{ width: 300 }} value={v} onChange={(e) => setV(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />
        <button className="adm-btn" type="submit" disabled={!ok}>
          조회
        </button>
      </span>
    </form>
  );
}

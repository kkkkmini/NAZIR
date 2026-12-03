"use client";

import Link from "next/link";
import { adminApi } from "../api/endpoints";
import type { CatalogShow } from "../api/types";
import { formatDateTime, formatSessionTime } from "../model/format";
import { SALES_STATUS } from "../model/labels";
import { useAsync } from "../ui/hooks";
import { Callout, EmptyState, ErrorState, LoadingBlock, LoadingRows, PageHeader, StatusBadge } from "../ui/primitives";

/** 공연·회차 조회(읽기 전용). 등록·수정·판매 상태 변경은 관리자 API가 없어 제공하지 않는다(BE-01~03). */
export function ShowsView() {
  const shows = useAsync(() => adminApi().shows(), []);
  return (
    <>
      <PageHeader title="공연·회차" description="공개 카탈로그 기준 공연과 회차별 좌석 현황입니다. 좌석 수는 서버가 조회 시점에 계산한 값입니다." />
      <Callout tone="blue">
        공연·회차 등록, 가격 변경, 회차 판매 상태 변경은 아직 관리자 API가 없어 콘솔에서 할 수 없습니다(개발팀 관리). 비공개(DRAFT) 공연은 이 목록에 나타나지 않습니다.
      </Callout>
      {shows.status === "error" ? (
        <ErrorState error={shows.error} onRetry={shows.reload} />
      ) : !shows.data ? (
        <LoadingBlock />
      ) : shows.data.items.length === 0 ? (
        <EmptyState title="공개된 공연이 없습니다" />
      ) : (
        shows.data.items.map((s) => <ShowSessions key={s.id} show={s} />)
      )}
    </>
  );
}

function ShowSessions({ show }: { show: CatalogShow }) {
  const sessions = useAsync(() => adminApi().showSessions(show.id), [show.id]);
  return (
    <section className="adm-panel">
      <div className="adm-panel-head">
        <h2>{show.title}</h2>
        {show.status === "CLOSED" && <span className="adm-badge">종료</span>}
        <span className="adm-spacer" />
        <span className="muted" style={{ fontSize: 12.5 }}>
          {show.venue.name} · 판매 {formatDateTime(show.salesOpensAt)} ~ {formatDateTime(show.salesClosesAt)}
        </span>
      </div>
      {sessions.status === "error" ? (
        <ErrorState error={sessions.error} onRetry={sessions.reload} />
      ) : !sessions.data ? (
        <LoadingRows rows={3} cols={7} />
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>회차</th>
                <th>판매 표시 상태</th>
                <th className="num">판매 가능</th>
                <th className="num">임시 점유</th>
                <th className="num">판매 완료</th>
                <th className="num">차단</th>
                <th className="num">전체</th>
                <th>주문당 최대</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sessions.data.items.map((x) => (
                <tr key={x.id}>
                  <td>{formatSessionTime(x.startsAt)}</td>
                  <td>
                    <StatusBadge map={SALES_STATUS} value={x.status} />
                  </td>
                  <td className="num">{x.seats.available}</td>
                  <td className="num">{x.seats.held}</td>
                  <td className="num">{x.seats.sold}</td>
                  <td className="num">{x.seats.blocked}</td>
                  <td className="num">{x.seats.total}</td>
                  <td className="num">{x.maxSeatsPerOrder}매</td>
                  <td>
                    <Link className="adm-link" href={`/admin/seats?session=${x.id}`}>
                      좌석
                    </Link>
                    {" · "}
                    <Link className="adm-link" href={`/admin/orders?sessionId=${x.id}`}>
                      주문
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

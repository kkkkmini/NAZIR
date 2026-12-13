"use client";

import {ManualHealthView} from "./manual-health-view";
import {BackupPane} from "../settings/settings-modal";
import { useAdminApi, useOps } from "../api/context";
import { OpsServiceStatus, OpsSheetsView, SettingsTabs, TechDiagnostics } from "../settings/ops-settings";
import Link from "../ui/link";
import { useState } from "react";
import { AdminApiError } from "../api/client";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import type { DeadOutboxRow } from "../api/types";
import { formatDateTime, reasonError } from "../model/format";
import { CASE_SEVERITY, OUTBOX_FAILURE, textOf } from "../model/labels";
import { useAsync, useMutation } from "../ui/hooks";
import { Callout, ConfirmDialog, EmptyState, ErrorState, IdText, LoadingRows, PageHeader, ReasonField, StatusBadge, useToast } from "../ui/primitives";

const JOB_LABEL: Record<string, string> = {
  "expire-orders": "점유 만료 처리",
  "recover-payments": "결제 결과 복구",
  "deliver-outbox": "Sheets 전송",
  "check-consistency": "정합성 점검",
};
const DELIVERY: Record<string, string> = { PENDING: "발송 대기(채널 미연결)", SENT: "발송됨", FAILED: "발송 실패", DEAD: "발송 중단" };

/** 시스템 상태 (GET /admin/monitoring — MFA 인증 세션 필요). 알림은 '의도 기록'일 뿐 실제 발송 확인이 아니다. */
export function SystemView({manualTransfer=false}:{manualTransfer?:boolean}={}) {
  const ops=useOps();return ops?<OpsServiceStatus/>:manualTransfer?<ManualHealthView/>:<LiveSystemView/>;
}

function LiveSystemView() {
  const api = useAdminApi();
  const m = useAsync(() => api.monitoring(PAGE_SIZE_DEFAULT), []);
  const mfaNeeded = m.error instanceof AdminApiError && m.error.code === "MFA_SESSION_REQUIRED";
  return (
    <>
      <PageHeader
        title="서비스 상태"
        description="예약 작업의 최근 실행, 운영 알림 기록, PG 대사 보고서 실행 내역입니다. 서버가 종합 상태(정상·확인 필요·장애)를 주지 않아(BE-30) 화면이 '정상'으로 판정하지 않습니다."
        actions={
          <button type="button" className="adm-btn" onClick={m.reload} disabled={m.status === "loading"}>
            새로고침
          </button>
        }
      />
      <SettingsTabs />
      <TechDiagnostics />
      {m.status === "error" ? (
        mfaNeeded ? (
          <Callout tone="amber" title="MFA 인증 세션이 필요합니다.">
            모니터링은 MFA로 로그인한 세션에서만 볼 수 있습니다. <Link className="adm-link" href="/admin/settings">관리자 설정</Link>에서 MFA를 등록한 뒤 다시 로그인하세요.
          </Callout>
        ) : (
          <ErrorState error={m.error} onRetry={m.reload} />
        )
      ) : !m.data ? (
        <LoadingRows />
      ) : (
        <>
          <Callout tone="amber">외부 알림 채널이 연결되지 않았습니다(NOT_CONNECTED). 아래 알림은 서버에 기록된 알림 의도이며, 담당자에게 실제로 전달되었음을 뜻하지 않습니다.</Callout>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>예약 작업 최근 실행</h2>
            </div>
            {m.data.jobs.length === 0 ? (
              <div className="adm-panel-body muted">실행 기록이 없습니다(예약 실행 미활성화 또는 기록 비활성화).</div>
            ) : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>작업</th>
                      <th>시작</th>
                      <th>종료</th>
                      <th>결과</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.data.jobs.map((j) => (
                      <tr key={j.job}>
                        <td>{JOB_LABEL[j.job] ?? j.job}</td>
                        <td className="time">{formatDateTime(j.startedAt, true)}</td>
                        <td className="time">{formatDateTime(j.finishedAt, true)}</td>
                        <td>{j.outcome ?? <span className="muted">진행 중·미기록</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>운영 알림 기록</h2>
              <span className="muted">최근 {m.data.alerts.length}건</span>
            </div>
            {m.data.alerts.length === 0 ? (
              <div className="adm-panel-body muted">알림 기록이 없습니다.</div>
            ) : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>코드</th>
                      <th>중요도</th>
                      <th>발송 상태</th>
                      <th>기록</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.data.alerts.map((a) => (
                      <tr key={a.id}>
                        <td className="mono">{a.code}</td>
                        <td>
                          <StatusBadge map={CASE_SEVERITY} value={a.severity} />
                        </td>
                        <td>{textOf(DELIVERY, a.deliveryState)}</td>
                        <td className="time">{formatDateTime(a.createdAt, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>PG 대사 보고서 실행</h2>
            </div>
            {m.data.reports.length === 0 ? (
              <div className="adm-panel-body muted">실행 기록이 없습니다.</div>
            ) : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>기간</th>
                      <th className="num">보고 항목</th>
                      <th className="num">일치 원장 행</th>
                      <th>실행</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.data.reports.map((r) => (
                      <tr key={r.id}>
                        <td className="time">
                          {formatDateTime(r.from)} ~ {formatDateTime(r.to)}
                        </td>
                        <td className="num">{r.reportEntries}</td>
                        <td className="num">{r.matchedLedgerRows}</td>
                        <td className="time">{formatDateTime(r.createdAt, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

/** Sheets 연동 실패 이벤트 (GET /admin/outbox?status=DEAD, POST /admin/outbox/{id}/retry). DB가 정본, Sheets는 읽기 전용 미러. */
export function SheetsView({manualTransfer=false}:{manualTransfer?:boolean}={}) {
  const ops=useOps();return ops?<OpsSheetsView/>:manualTransfer?<><PageHeader title="데이터 백업"/><BackupPane/></>:<LiveSheetsView/>;
}

function LiveSheetsView() {
  const api = useAdminApi();
  const list = useAsync(() => api.deadOutbox(100), []);
  const toast = useToast();
  const [target, setTarget] = useState<DeadOutboxRow | null>(null);
  return (
    <>
      <PageHeader
        title="Google Sheets 연동"
        description="Google Sheets는 DB의 읽기 전용 미러입니다. 전송 시도 한도를 모두 소진한(DEAD) 이벤트만 표시합니다."
        actions={
          <button type="button" className="adm-btn" onClick={list.reload}>
            새로고침
          </button>
        }
      />
      <SettingsTabs />
      <Callout tone="blue">재전송은 원본 이벤트·순서·버전을 바꾸지 않고 전송 주기를 새로 시작합니다. 이벤트 형식 오류는 재전송할 수 없으며 개발 확인이 필요합니다. 예매·결제·환불에는 영향을 주지 않습니다.</Callout>
      {list.status === "error" ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingRows cols={6} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="전송 실패 이벤트가 없습니다" />
        </div>
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>이벤트</th>
                <th>주문</th>
                <th>유형</th>
                <th className="num">버전</th>
                <th className="num">시도</th>
                <th>실패 원인</th>
                <th>최종 갱신</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((e) => {
                const retryable = e.failureCode === "MIRROR_WRITE_FAILED" || e.failureCode === "LEASE_ATTEMPTS_EXHAUSTED";
                return (
                  <tr key={e.id}>
                    <td>
                      <IdText id={e.id} />
                    </td>
                    <td>
                      <IdText id={e.orderId} href={`/admin/orders/${e.orderId}`} />
                    </td>
                    <td className="mono">{e.eventType}</td>
                    <td className="num">{e.version}</td>
                    <td className="num">{e.attemptCount}</td>
                    <td>{e.failureCode ? textOf(OUTBOX_FAILURE, e.failureCode) : <span className="muted">미분류</span>}</td>
                    <td className="time">{formatDateTime(e.updatedAt)}</td>
                    <td>
                      {retryable ? (
                        <button type="button" className="adm-btn adm-btn-sm" onClick={() => setTarget(e)}>
                          재전송
                        </button>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>
                          재전송 불가
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {target && (
        <RetryDialog
          row={target}
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null);
            toast("재전송 대기열에 다시 넣었습니다.");
            list.reload();
          }}
        />
      )}
    </>
  );
}

function RetryDialog({ row, onClose, onDone }: { row: DeadOutboxRow; onClose: () => void; onDone: () => void }) {
  const api = useAdminApi();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const err = reasonError(reason);
  const m = useMutation(() => api.retryOutbox(row.id, reason.trim()));
  return (
    <ConfirmDialog
      title="Sheets 재전송"
      description={`${row.eventType} (버전 ${row.version}) 이벤트를 다시 전송 대기열에 넣습니다. 이전 시도 기록은 감사 로그에 보존됩니다.`}
      confirmLabel="재전송"
      busy={m.busy}
      error={m.error}
      onClose={onClose}
      onConfirm={async () => {
        setTouched(true);
        if (err) return;
        const r = await m.run();
        if (r.ok) onDone();
      }}
    >
      <ReasonField value={reason} onChange={setReason} label="재전송 사유" error={touched ? err : null} />
    </ConfirmDialog>
  );
}

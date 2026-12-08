"use client";
import {adminClient} from "../api/client";
import {useAdminSession} from "../shell/session";
import {useAsync} from "../ui/hooks";
import {PageHeader,Callout,ErrorState,LoadingRows} from "../ui/primitives";
import {SettingsTabs} from "../settings/ops-settings";
import Link from "../ui/link";
import {formatDateTime} from "../model/format";
type Health={asOf:string;orderMismatch:number;holdMismatch:number;ticketMismatch:number;quotaMismatch:number;missingHistory:number;dueUnreported:number;protectedReported:number;unsettledRefunds:number;jobs:{job:string;startedAt:string;finishedAt:string|null;outcome:string|null}[]};
const CHECKS=[["orderMismatch","주문 좌석·금액"],["holdMismatch","점유 상태"],["ticketMismatch","티켓 소유권"],["quotaMismatch","좌석 수량 원장"],["missingHistory","Outbox 이력"]] as const;
const JOBS=[["expire-orders","자동 만료"],["deliver-outbox","Sheets 전송"],["check-consistency","정합성 검사"]] as const;
export function ManualHealthView(){
 const {me}=useAdminSession();
 const h=useAsync(signal=>me.role==="SUPER_ADMIN"?adminClient().request<Health>("/admin/manual-transfer/health",{signal}):Promise.resolve(null),[me.role]);
 return <><PageHeader title="서비스 상태" description="격리 테스트 DB의 기록과 최근 작업 실행을 확인합니다." actions={<button type="button" className="adm-btn" onClick={h.reload}>새로고침</button>}/><SettingsTabs/><Callout tone="blue">조회 전용입니다. 자동 복구, 실제 은행 연결, 예약 실행 및 외부 시트 성공을 보장하지 않습니다.</Callout>{me.role!=="SUPER_ADMIN"?<Callout tone="amber">테스트 최고관리자 전용입니다.</Callout>:h.status==="error"?<ErrorState error={h.error} onRetry={h.reload}/>:h.status==="loading"||!h.data?<LoadingRows/>:<>
 <p>기준 {formatDateTime(h.data.asOf,true)}</p><section className="adm-panel"><div className="adm-panel-head"><h2>DB 정합성 확인</h2></div><div className="adm-panel-body"><dl className="adm-dl">{CHECKS.map(([key,label])=><div key={key} className="contents"><dt>{label}</dt><dd>{h.data![key]===0?"발견된 불일치 없음":h.data![key]+"건 · 확인 필요"}</dd></div>)}</dl></div></section>
 <section className="adm-panel"><div className="adm-panel-head"><h2>운영 대기 업무</h2></div><div className="adm-panel-body"><dl className="adm-dl"><dt>미신고 만료 대상</dt><dd><Link href="/admin/deposits?view=due">{h.data.dueUnreported}건</Link></dd><dt>신고 보호 주문</dt><dd><Link href="/admin/deposits?view=reported">{h.data.protectedReported}건</Link></dd><dt>진행 중 환불</dt><dd><Link href="/admin/deposits?view=refunds">{h.data.unsettledRefunds}건</Link></dd></dl></div></section>
 <section className="adm-panel"><div className="adm-panel-head"><h2>최근 예약 작업 실행 기록</h2></div><div className="adm-table-wrap"><table className="adm-table"><thead><tr><th>작업</th><th>시작</th><th>종료</th><th>기록 결과</th></tr></thead><tbody>{JOBS.map(([id,label])=>{const j=h.data!.jobs.find(x=>x.job===id);return <tr key={id}><td>{label}</td><td>{j?formatDateTime(j.startedAt,true):"—"}</td><td>{j?.finishedAt?formatDateTime(j.finishedAt,true):"—"}</td><td>{j?.outcome??(j?"진행 중·종료 기록 없음":"실행 기록 없음")}</td></tr>;})}</tbody></table></div></section></>}</>;
}

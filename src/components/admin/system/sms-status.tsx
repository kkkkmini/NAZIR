"use client";
import {adminClient} from "../api/client";
import {useAsync} from "../ui/hooks";
import {Badge,ErrorState,LoadingRows,RefreshButton} from "../ui/primitives";
import {formatDateTime} from "../model/format";

type Row={id:string;orderNumber:string;kind:string;status:string;failureCode:string|null;createdAt:string};
type Data={mode:"off"|"mock"|"live";dailyLimit:number|null;items:Row[]};
const KINDS:Record<string,string>={CONFIRMED:"예매 확정",REFUNDED:"환불 완료",REMINDER:"공연 전날 안내"};
const STATUSES:Record<string,string>={SENDING:"요청 중",ACCEPTED:"솔라피 접수",FAILED:"실패",UNKNOWN:"확인 필요",MOCKED:"모의 발송",SKIPPED:"연락처 없음"};
export function SmsStatus(){
 const result=useAsync(signal=>adminClient().request<Data>("/admin/manual-transfer/sms",{signal}),[]);
 const data=result.data;
 return <section className="adm-panel">
  <div className="adm-panel-head"><h2>문자 발송</h2><span className="adm-spacer"/><RefreshButton onClick={result.reload}/></div>
  {result.status==="error"?<ErrorState error={result.error} onRetry={result.reload}/>:!data?<LoadingRows/>:<>
   <div className="adm-panel-body">
    <div className="adm-row"><Badge tone={data.mode==="live"?"green":"gray"}>{data.mode==="live"?"자동 발송 활성":data.mode==="mock"?"모의 발송":"비활성"}</Badge>{data.dailyLimit!==null&&<span className="muted">24시간 한도 {data.dailyLimit}건</span>}</div>
    <p className="muted">접수는 수신 완료를 뜻하지 않습니다. 실패 또는 확인 필요 건은 솔라피 콘솔에서 확인하세요. 자동 중복 재발송은 하지 않습니다.</p>
    <a className="adm-link" href="https://console.solapi.com/" target="_blank" rel="noreferrer">솔라피 발송 내역 · 잔액 확인</a>
   </div>
   {data.items.length===0?<div className="adm-panel-body muted">아직 발송 기록이 없습니다.</div>:<div className="adm-table-wrap"><table className="adm-table adm-table-cards">
    <thead><tr><th>예매번호</th><th>유형</th><th>상태</th><th>시간</th></tr></thead>
    <tbody>{data.items.map(row=><tr key={row.id}>
     <td className="adm-card-title">{row.orderNumber}</td><td data-label="유형">{KINDS[row.kind]??row.kind}</td>
     <td data-label="상태"><Badge tone={row.status==="ACCEPTED"?"green":row.status==="FAILED"?"red":row.status==="UNKNOWN"?"amber":"gray"}>{STATUSES[row.status]??row.status}</Badge>{row.failureCode&&<span className="muted"> {row.failureCode}</span>}</td>
     <td data-label="시간">{formatDateTime(row.createdAt,true)}</td>
    </tr>)}</tbody>
   </table></div>}
  </>}
 </section>;
}

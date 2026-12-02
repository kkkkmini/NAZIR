import {createHash} from "node:crypto";
import type {SqlExecutor} from "../db/sql";
import {inspectScopedReport,type ReportPort,type ReportScope} from "./scoped-reconciliation";
/** Complete trusted report snapshot, one-direction evidence comparison only.
 * External read outside any DB transaction. Persist aggregate counts and alert atomically.
 * No raw provider records, merchant ID, payment ID or state changes.
 */
export async function recordReportAudit(sql:SqlExecutor,port:ReportPort,scope:ReportScope,maxEntries:number){
 const result=await inspectScopedReport(sql,port,scope,maxEntries);
 const hash=createHash("sha256").update(JSON.stringify([scope.provider,scope.merchantId,scope.from,scope.to])).digest("hex");
 const critical=Object.entries(result.issues).some(([code,count])=>code!=="REFUND_PENDING_VERIFICATION"&&count>0);
 const [r]=await sql<{id:string;alert_created:boolean}>(`WITH run AS (
  INSERT INTO pg_reconciliation_runs(scope_hash,report_from,report_to,report_entries,matched_ledger_rows,issues)
  VALUES($1,$2::timestamptz,$3::timestamptz,$4::int,$5::int,$6::jsonb) RETURNING id
 ), alert AS (
  INSERT INTO operational_alerts(code,dedupe_key,severity)
  SELECT 'PG_RECONCILIATION_MISMATCH','pg-report:'||$1,'CRITICAL' FROM run WHERE $7::boolean
  ON CONFLICT(code,dedupe_key) DO NOTHING RETURNING id
 ) SELECT run.id,EXISTS(SELECT 1 FROM alert) AS alert_created FROM run`,[hash,scope.from,scope.to,result.reportEntries,result.matchedLedgerRows,JSON.stringify(result.issues),critical]);
 return {...result,runId:r.id,alertCreated:r.alert_created};
}

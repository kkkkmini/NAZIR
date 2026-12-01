import {readReportLedger,reconcilePgReport,type PgIssueCode,type PgReportEntry} from "./pg-reconciliation";
import type {SqlExecutor} from "../db/sql";
import type {PaymentProviderName} from "../payments/providers/types";
export interface ReportScope {provider:PaymentProviderName;merchantId:string;from:string;to:string;}
export interface ScopedReport {scope:ReportScope;complete:boolean;entries:readonly (PgReportEntry&{merchantId:string})[];}
export interface ReportPort {read(scope:ReportScope,maxEntries:number):Promise<ScopedReport>;}
/** Contract for a trusted server-side report port. No live adapter, no browser input, no state transition.
 * Reject incomplete/mixed scopes and oversize reports rather than infer absent payments.
 */
export async function inspectScopedReport(sql:SqlExecutor,port:ReportPort,scope:ReportScope,maxEntries:number){
 if(!["MOCK","TOSS"].includes(scope.provider)||!/^[A-Za-z0-9_.-]{1,64}$/.test(scope.merchantId)||
   !Number.isFinite(Date.parse(scope.from))||!Number.isFinite(Date.parse(scope.to))||
   new Date(scope.from).toISOString()!==scope.from||new Date(scope.to).toISOString()!==scope.to||
   Date.parse(scope.to)<=Date.parse(scope.from)||!Number.isInteger(maxEntries)||maxEntries<1||maxEntries>10000)throw new Error("INVALID_REPORT_SCOPE");
 const report=await port.read(scope,maxEntries);
 if(report.complete!==true||report.scope.provider!==scope.provider||report.scope.merchantId!==scope.merchantId||
    report.scope.from!==scope.from||report.scope.to!==scope.to||report.entries.length>maxEntries||
    report.entries.some(e=>e.provider!==scope.provider||e.merchantId!==scope.merchantId))throw new Error("REPORT_SCOPE_UNVERIFIED");
 const ledger=await readReportLedger(sql,scope.provider,report.entries,maxEntries);
 const issues=reconcilePgReport(report.entries,ledger);
 const counts:Partial<Record<PgIssueCode,number>>={};
 for(const i of issues)counts[i.code]=(counts[i.code]??0)+1;
 return {reportEntries:report.entries.length,matchedLedgerRows:ledger.length,issues:counts};
}

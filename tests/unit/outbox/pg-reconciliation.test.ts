import {describe,expect,it} from "vitest";
import {reconcilePgReport,readReportLedger,type PgReportEntry,type LedgerPayment} from "../../../src/server/outbox/pg-reconciliation";
import type {SqlExecutor} from "../../../src/server/db/sql";
const report:PgReportEntry={provider:"MOCK",providerPaymentId:"key-secret",merchantPaymentRef:"ref-123",approvedAmount:BigInt(40000),canceledAmount:BigInt(0),currency:"KRW"};
const payment:LedgerPayment={id:"internal-id",provider:"MOCK",providerPaymentId:report.providerPaymentId,merchantPaymentRef:report.merchantPaymentRef,status:"SUCCEEDED",requestedAmount:BigInt(40000),approvedAmount:BigInt(40000),refundedAmount:BigInt(0),pendingRefundAmount:BigInt(0),currency:"KRW"};
describe("PG daily report reconciliation",()=>{
  it("matches approved payment and never infers failure from absent report",()=>{
    expect(reconcilePgReport([report],[payment])).toEqual([]);
    expect(reconcilePgReport([],[payment])).toEqual([]);
  });
  it("detects unmatched and conflicting identity without exposing provider keys",()=>{
    expect(reconcilePgReport([report],[])).toEqual([{code:"UNMATCHED_APPROVAL"}]);
    expect(reconcilePgReport([report],[{...payment,providerPaymentId:"other"}])).toEqual([{code:"IDENTITY_MISMATCH",paymentId:payment.id}]);
  });
  it("detects unrecorded approval without approving payment",()=>{
    expect(reconcilePgReport([report],[{...payment,status:"UNKNOWN",approvedAmount:null}])).toEqual([{code:"UNRECORDED_APPROVAL",paymentId:payment.id}]);
  });
  it("distinguishes pending cancellation verification from unrecorded or mismatched refunds",()=>{
    const canceled={...report,canceledAmount:BigInt(10000)};
    expect(reconcilePgReport([canceled],[payment])[0].code).toBe("REFUND_UNRECORDED");
    expect(reconcilePgReport([canceled],[{...payment,pendingRefundAmount:BigInt(10000)}])[0].code).toBe("REFUND_PENDING_VERIFICATION");
    expect(reconcilePgReport([report],[{...payment,refundedAmount:BigInt(10000)}])[0].code).toBe("REFUND_MISMATCH");
  });
  it("detects amount and invalid or duplicate report entries",()=>{
    expect(reconcilePgReport([{...report,approvedAmount:BigInt(50000)}],[payment])[0].code).toBe("AMOUNT_MISMATCH");
    expect(reconcilePgReport([report,report],[payment])).toEqual([{code:"DUPLICATE_REPORT_ENTRY"}]);
    expect(reconcilePgReport([{...report,canceledAmount:BigInt(50000)}],[payment])).toEqual([{code:"INVALID_REPORT_ENTRY"}]);
  });
  it("bounds ledger read and parameterizes identifiers",async()=>{
    let parameters:unknown[]=[];
    const sql:SqlExecutor=async<T>(_q:string,p:unknown[])=>{parameters=p;return [{id:payment.id,provider:"MOCK",provider_payment_id:report.providerPaymentId,merchant_payment_ref:report.merchantPaymentRef,status:"SUCCEEDED",requested_amount:"40000",approved_amount:"40000",refunded_amount:"0",pending_refund_amount:"0",currency:"KRW"}] as T[];};
    expect(await readReportLedger(sql,"MOCK",[report],1)).toEqual([payment]);
    expect(parameters).toEqual(["MOCK",[report.providerPaymentId],[report.merchantPaymentRef]]);
    await expect(readReportLedger(sql,"MOCK",[report,report],1)).rejects.toThrow("INVALID_REPORT_BUDGET");
    await expect(readReportLedger(sql,"TOSS",[report],1)).rejects.toThrow("MIXED_REPORT_PROVIDER");
  });
});

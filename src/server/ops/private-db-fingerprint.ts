import {createHash} from "node:crypto";
import type {SqlExecutor} from "../db/sql";
const TABLES=["orders","order_items","payments","tickets","seat_holds","session_seats","outbox_events","outbox_attempt_logs","purchase_quotas","refunds","refund_items","review_cases","internal_job_runs","operational_alerts","operational_alert_deliveries","_prisma_migrations"] as const;
/** Only aggregate fingerprints escape this function. Never print row data or credentials. Run against frozen synthetic DBs. */
export async function privateDbFingerprint(sql:SqlExecutor){
  const tables:Record<string,{count:number;sha256:string}>={};
  for(const table of TABLES){
    const [n]=await sql<{n:number}>(`SELECT count(*)::int AS n FROM public."${table}"`,[]);
    if(!n||!Number.isInteger(n.n)||n.n<0||n.n>100000)throw new Error("PRIVATE_FINGERPRINT_LIMIT");
    const rows=await sql<{row:string}>(`SELECT to_jsonb(t)::text AS row FROM public."${table}" t ORDER BY to_jsonb(t)::text COLLATE "C"`,[]);
    if(rows.length!==n.n)throw new Error("PRIVATE_FINGERPRINT_CHANGED");
    const hash=createHash("sha256");
    for(const r of rows)hash.update(JSON.stringify(r.row)+"\n");
    tables[table]={count:n.n,sha256:hash.digest("hex")};
  }
  const [seq]=await sql<{value:string;called:boolean}>("SELECT last_value::text AS value,is_called AS called FROM public.order_number_seq",[]);
  if(!seq)throw new Error("PRIVATE_FINGERPRINT_SEQUENCE");
  return {tables,sequence:seq};
}

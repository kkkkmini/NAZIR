import { z } from "zod";
import { isValidToken } from "../lib/cookies";
import { decryptPii } from "../lib/crypto/pii";
import { AppError } from "../lib/errors";
import {
  csrf,
  failure,
  limitedText,
  response,
  token,
  unauthorized,
  unavailable,
} from "./auth-route";
import { requireAdminInTx, requireFreshRememberedAdmin } from "./session-store";
import { ADMIN_SENSITIVE_MS } from "./session-policy";
import type { TransferAdminDeps } from "./manual-transfer-route";
import type { SqlExecutor } from "../db/sql";
import {
  smsBody,
  type Kind,
  type Task,
  type SmsData,
  type Action,
} from "@/shared/manual-sms";

const input = z
  .object({
    orderId: z.uuid(),
    key: z.string().min(1).max(200),
    version: z.uuid().nullable(),
    action: z.enum([
      "claim",
      "release",
      "sent",
      "record",
      "resend",
      "takeover",
    ]),
  })
  .strict();
const invalid = () =>
  new AppError("VALIDATION_FAILED", "문자 요청을 확인해 주세요.");
const conflict = () =>
  new AppError(
    "INVALID_STATE_TRANSITION",
    "다른 담당자가 처리했거나 예매 상태가 변경되었습니다.",
  );
type Log = {
  id: string;
  key: string;
  kind: Kind;
  admin: string;
  owner: string;
  action: Action;
  at: string;
  resending: boolean;
};
type Row = {
  id: string;
  number: string;
  status: string;
  total: number;
  discount: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  starts_at: Date;
  now: Date;
  tomorrow: boolean;
  live: string[];
  all_seats: string[];
  logs: Log[];
  review: { id: string; amount: number } | null;
  refunds: {
    id: string;
    status: string;
    seats: string[];
    original: number;
    amount: number;
    destination: string | null;
  }[];
};
const sql = `SELECT o.id,o.order_number AS number,o.status,o.total_amount::int AS total,o.discount_kind AS discount,
 CASE WHEN $1::uuid IS NOT NULL THEN o.customer_phone END AS customer_phone,
 CASE WHEN $2::boolean THEN o.customer_name END AS customer_name,
 s.starts_at,statement_timestamp() AS now,
 (s.starts_at AT TIME ZONE 'Asia/Seoul')::date=(statement_timestamp() AT TIME ZONE 'Asia/Seoul')::date+1 AS tomorrow,
 seats.live,seats.all_seats,
 ARRAY(SELECT json_build_object('id',a.id,'key',a.after_data->>'key','kind',a.after_data->>'kind','admin',a.admin_id,'owner',d.name,'at',a.created_at,'action',a.after_data->>'action','resending',a.after_data->'resending')
 FROM admin_audit_logs a JOIN admins d ON d.id=a.admin_id WHERE a.target_id=o.id AND a.target_type='ORDER' AND a.action='MANUAL_SMS_STATE' ORDER BY (a.after_data->>'revision')::int DESC) AS logs,
 (SELECT json_build_object('id',a.id,'amount',(a.after_data->>'amountWon')::int-(a.after_data->>'returnedWon')::int)
 FROM admin_audit_logs a WHERE a.target_id=o.id AND a.target_type='ORDER' AND a.action='MANUAL_RECEIPT_AMOUNT_REVIEWED' ORDER BY (a.after_data->>'revision')::int DESC LIMIT 1) AS review,
 ARRAY(SELECT json_build_object('id',r.id,'status',r.status,'amount',r.total_amount,'original',sum(i.price),'destination',CASE WHEN $1::uuid IS NOT NULL AND $2::boolean AND r.status='COMPLETED' THEN r.refund_destination_encrypted END,'seats',array_agg(coalesce(st.seat_label,concat(st.row_label,st.seat_number)) ORDER BY st.seat_label))
 FROM refunds r JOIN refund_items ri ON ri.refund_id=r.id JOIN order_items i ON i.id=ri.order_item_id JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats st ON st.id=ss.seat_id
 WHERE r.order_id=o.id AND r.provider='MANUAL_TRANSFER' AND r.refund_type='SEAT' AND r.status IN ('REQUESTED','VERIFYING','COMPLETED') GROUP BY r.id ORDER BY r.created_at DESC) AS refunds
 FROM orders o JOIN show_sessions s ON s.id=o.show_session_id
 CROSS JOIN LATERAL (SELECT array_agg(coalesce(st.seat_label,concat(st.row_label,st.seat_number)) ORDER BY st.seat_label) AS all_seats,
 array_agg(coalesce(st.seat_label,concat(st.row_label,st.seat_number)) ORDER BY st.seat_label) FILTER(WHERE t.status='ISSUED') AS live
 FROM order_items i JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats st ON st.id=ss.seat_id LEFT JOIN tickets t ON t.order_item_id=i.id WHERE i.order_id=o.id) seats
 WHERE o.payment_mode='MANUAL_TRANSFER' AND o.customer_pii_erased_at IS NULL AND ($1::uuid IS NULL OR o.id=$1::uuid)
 AND o.status IN ('PENDING','PAID','REFUNDED') ORDER BY o.created_at DESC`;

const dateFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
function tasks(r: Row, admin: string, deps: TransferAdminDeps): Task[] {
  const items: Task[] = [];
  const date = dateFmt.format(r.starts_at);
  let name = "",
    phone = "";
  if (r.customer_name) {
    const keys = deps.piiKeys();
    name = decryptPii(keys, "orders.customer_name", r.customer_name);
    if (r.customer_phone)
      phone = decryptPii(
        keys,
        "orders.customer_phone",
        r.customer_phone,
      ).replace(/[- ]/g, "");
    if (!/^01[016789]\d{7,8}$/.test(phone)) phone = "";
  }
  function add(
    kind: Kind,
    ref: string,
    labels: string[],
    original = 0,
    refund = 0,
    destination: string | null = null,
  ) {
    const key = kind + ":" + ref;
    const last = r.logs.find((x) => x.key === key);
    const state = !last
      ? "waiting"
      : last.action === "sent" ||
          last.action === "record" ||
          (last.action === "release" && last.resending)
        ? "sent"
        : last.action === "release"
          ? "waiting"
          : r.now.getTime() - Date.parse(last.at) >= 600000
            ? "check"
            : "claimed";
    const display =
      state === "sent"
        ? r.logs.find(
            (x) => x.key === key && ["sent", "record"].includes(x.action),
          )
        : last;
    const seats =
      labels
        .map((l) =>
          l.replace(
            /^([A-J])(?:열\s*)?(\d{1,2})번?$/i,
            (_, row, n) => row + n.padStart(2, "0"),
          ),
        )
        .join(", ") +
      " (" +
      labels.length +
      "매)";
    let refundDestination: { bank: string; accountNumber: string; accountHolder: string } | undefined;
    if (phone && kind === "refunded" && destination) {
      const decoded = JSON.parse(decryptPii(deps.piiKeys(), "refunds.destination", destination));
      // Never use order-level or another partial refund's bank details.
      if (decoded.refundId !== ref || typeof decoded.bank !== "string" || typeof decoded.accountHolder !== "string" || typeof decoded.accountNumber !== "string" || !/^\d{6,20}$/.test(decoded.accountNumber)) throw new Error("Invalid refund destination binding");
      refundDestination = { bank: decoded.bank, accountHolder: decoded.accountHolder, accountNumber: decoded.accountNumber };
    }
    const body = phone
      ? smsBody(kind, {
          number: r.number,
          discount: r.discount,
          date,
          name,
          seats,
          total: r.total,
          received: r.review?.amount ?? 0,
          original,
          refund,
          refundDestination,
        })
      : "";
    items.push({
      orderId: r.id,
      number: r.number,
      key,
      kind,
      state,
      version: last?.id ?? null,
      owner: state === "waiting" ? null : (display?.owner ?? null),
      at: display?.at ?? null,
      mine: last?.admin === admin,
      name,
      phone,
      body,
      date,
      seats,
      previouslySent: !!last?.resending || state === "sent",
    });
  }
  if (r.status === "PAID" && r.live?.length && r.starts_at > r.now) {
    if (r.tomorrow) add("reminder", r.id, r.live);
    if (!r.refunds.length) add("confirmed", r.id, r.live);
  }
  if (r.review && r.review.amount > 0 && r.all_seats?.length) {
    if (
      r.status === "PENDING" &&
      r.review.amount < r.total &&
      r.starts_at > r.now
    )
      add("short", r.review.id, r.all_seats);
    if (r.review.amount > r.total) add("over", r.review.id, r.all_seats);
  }
  for (const f of r.refunds)
    add(
      f.status === "COMPLETED" ? "refunded" : "requested",
      f.id,
      f.seats,
      f.original,
      f.amount,
      f.destination,
    );
  return items;
}

export function allowed(t: Task, a: Action) {
  if (a === "record") return t.state === "waiting" || t.state === "check";
  if (a === "takeover") return t.state === "check";
  if (a === "resend") return t.state === "sent";
  if (a === "claim") return t.state === "waiting";
  return t.mine && (t.state === "claimed" || t.state === "check");
}
export async function changeSms(
  tx: SqlExecutor,
  admin: string,
  deps: TransferAdminDeps,
  body: z.infer<typeof input>,
) {
  // Serialize writers with order changes. Re-read committed audit events after acquiring the row.
  await tx("SELECT id FROM orders WHERE id=$1::uuid FOR UPDATE", [
    body.orderId,
  ]);
  const [row] = await tx<Row>(sql, [body.orderId, true]);
  const task = row && tasks(row, admin, deps).find((t) => t.key === body.key);
  if (!task || task.version !== body.version || !allowed(task, body.action))
    throw conflict();
  await tx(
    `INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data,created_at)
 VALUES($1::uuid,'MANUAL_SMS_STATE','ORDER',$2::uuid,$3::jsonb,clock_timestamp()) RETURNING id`,
    [
      admin,
      row.id,
      JSON.stringify({
        key: task.key,
        kind: task.kind,
        action: body.action,
        revision: row.logs.length + 1,
        resending: task.previouslySent,
      }),
    ],
  );
}
export async function handleSms(request: Request, deps: TransferAdminDeps) {
  try {
    if (!deps.enabled() || !deps.allowPasswordOnly) return unavailable();
    const session = token(request);
    if (!isValidToken(session)) return unauthorized();
    let body: z.infer<typeof input> | undefined;
    const params = new URL(request.url).searchParams;
    if (request.method === "POST") {
      csrf(request, deps);
      if (
        request.headers.get("content-type")?.split(";")[0] !==
        "application/json"
      )
        throw invalid();
      try {
        body = input.parse(JSON.parse(await limitedText(request)));
      } catch {
        throw invalid();
      }
    }
    const orderId = body?.orderId ?? params.get("orderId");
    if (orderId !== null && !z.uuid().safeParse(orderId).success)
      throw invalid();
    const data = await deps.tx(async (tx) => {
      const admin = await requireAdminInTx(
        tx,
        session,
        body ? "BANK_RECEIPT_RECORD" : "BANK_RECEIPT_READ",
        deps.allowPasswordOnly,
        true,
      );
      if (!admin) return null;
      if (body) await changeSms(tx, admin.id, deps, body);
      const rows = await tx<Row>(sql, [orderId, !params.has("count")]);
      // Refund SMS carries the actual bank account. Gate this returned snapshot; any audit mutation above rolls back on failure.
      if(rows.some(r=>r.refunds.some(f=>f.destination)))await requireFreshRememberedAdmin(tx,admin,ADMIN_SENSITIVE_MS);
      const items = rows.flatMap((row) => tasks(row, admin.id, deps));
      const pending = items.filter(
        (t) => t.state === "waiting" || t.state === "check",
      ).length;
      const history = orderId
        ? (rows[0]?.logs ?? [])
            .filter((x) => x.action === "sent" || x.action === "record")
            .map(({ id, key, kind, owner, at, action, resending }) => ({
              id, key, kind, owner, at, action, resending,
            }))
        : [];
      return {
        items: params.has("count") ? [] : items,
        pending,
        history,
      } satisfies SmsData;
    });
    return data ? response(data, 200) : unauthorized();
  } catch (e) {
    return failure(e);
  }
}

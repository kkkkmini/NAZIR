"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatWon } from "../booking/format";
import { apiPost } from "../identity/identity-api";

type Refund = { id: string; status: string; amount: number; seatLabels: string[] };
type Overview = { seats: { id: string; label: string; price: number }[]; refunds: Refund[] };
type Quote = { total: number; fee: number; quoteToken: string };
const initialAccount = { bank: "", accountNumber: "", accountHolder: "", reason: "" };
const button = "min-h-11 rounded-sm border border-rule px-4 py-2 text-sm font-semibold disabled:opacity-50";
const input = "mt-1 block min-h-11 w-full rounded-sm border border-rule px-3";
const status: Record<string, string> = {
  REQUESTED: "환불 접수 · 송금 대기",
  VERIFYING: "환불 처리 중",
  COMPLETED: "환불 송금 완료",
};

export function CustomerRefundForm({ orderId }: { orderId: string }) {
  const router = useRouter();
  const path = `/orders/${encodeURIComponent(orderId)}`;
  const lock = useRef(false);
  const requestKey = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [account, setAccount] = useState(initialAccount);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await fn(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "환불 정보를 확인하지 못했습니다."); }
    finally { lock.current = false; setBusy(false); }
  }

  async function load() {
    const response = await fetch(`/api/v1${path}/refunds`, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok) throw new Error(response.status === 401
      ? "예매에 사용한 카카오 계정으로 다시 로그인해 주세요." : "환불 정보를 불러오지 못했습니다.");
    setOverview(await response.json() as Overview);
    setSelected([]);
    setQuote(null);
    setConfirmed(false);
    requestKey.current = null;
  }

  function checkAmount(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      setQuote(await apiPost<Quote>(`${path}/refund-quote`, { orderItemIds: selected }));
      setConfirmed(false);
      requestKey.current = crypto.randomUUID();
    });
  }

  function submit() {
    if (!quote || !confirmed || !requestKey.current) return;
    const key = requestKey.current;
    void run(async () => {
      const refund = await apiPost<Refund>(`${path}/refund-request`,
        { orderItemIds: selected, quoteToken: quote.quoteToken, ...account }, { "Idempotency-Key": key });
      setOverview(current => current && ({
        seats: current.seats.filter(seat => !selected.includes(seat.id)),
        refunds: [refund, ...current.refunds.filter(item => item.id !== refund.id)],
      }));
      setAccount(initialAccount);
      setQuote(null);
      setSelected([]);
      setConfirmed(false);
      requestKey.current = null;
      setNotice("선택한 티켓이 취소되었으며 환불이 접수되었습니다.");
      router.refresh();
    });
  }

  return <section className="grid gap-4 border-y border-rule py-5" aria-label="취소 및 환불">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">취소 및 환불</h2>
      <button type="button" className={button} disabled={busy} onClick={() => void run(load)}>
        {overview ? "환불 상태 새로고침" : "환불 가능 좌석과 내역 보기"}
      </button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {overview && <>
      {overview.refunds.map(refund => <p key={refund.id} className="text-sm">
        {refund.seatLabels.join(", ")} · {formatWon(refund.amount)} · {status[refund.status] ?? "환불 상태 확인 필요"}
      </p>)}
      {overview.seats.length === 0 && <p className="text-sm">현재 취소할 수 있는 티켓이 없습니다.</p>}
      {overview.seats.length > 0 && !quote && <form onSubmit={checkAmount} autoComplete="off" className="grid gap-3">
        <fieldset disabled={busy} className="grid gap-2">
          <legend className="mb-2 font-semibold">취소할 좌석</legend>
          {overview.seats.map(seat => <label key={seat.id} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={selected.includes(seat.id)} onChange={event => {
              const checked = event.target.checked;
              setSelected(items => checked ? [...items, seat.id] : items.filter(id => id !== seat.id));
            }}/> {seat.label} · {formatWon(seat.price)}
          </label>)}
          <label>은행<input className={input} required maxLength={40} value={account.bank}
            onChange={event => setAccount({ ...account, bank: event.target.value })}/></label>
          <label>계좌번호<input className={input} inputMode="numeric" required maxLength={30} value={account.accountNumber}
            onChange={event => setAccount({ ...account, accountNumber: event.target.value })}/></label>
          <label>예금주<input className={input} required maxLength={60} value={account.accountHolder}
            onChange={event => setAccount({ ...account, accountHolder: event.target.value })}/></label>
          <label>취소 사유 (선택)<input className={input} maxLength={140} value={account.reason}
            onChange={event => setAccount({ ...account, reason: event.target.value })}/></label>
        </fieldset>
        <button className={button} disabled={busy || !selected.length}>환불 금액 확인</button>
      </form>}
      {quote && <div className="grid gap-3">
        <p className="font-semibold">환불 예정 {formatWon(quote.total)} · 수수료 {formatWon(quote.fee)}</p>
        <p className="text-sm">{overview.seats.filter(seat => selected.includes(seat.id)).map(seat => seat.label).join(", ")}</p>
        <p className="text-sm">{account.bank} · •••• {account.accountNumber.replace(/\D/g, "").slice(-4)} · {account.accountHolder}</p>
        <label className="text-sm"><input type="checkbox" checked={confirmed} disabled={busy}
          onChange={event => setConfirmed(event.target.checked)}/> 선택한 티켓은 즉시 취소되며 복구할 수 없음을 확인했습니다.</label>
        <button type="button" className={button} disabled={!confirmed || busy} onClick={submit}>취소 확정 및 환불 신청</button>
        <button type="button" className={button} disabled={busy} onClick={() => setQuote(null)}>신청 정보 수정</button>
      </div>}
    </>}
  </section>;
}

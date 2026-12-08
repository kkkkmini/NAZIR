"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatWon, fullFmt, timeFmt } from "@/components/booking/format";
import { clearWishSeats, readWish } from "@/components/booking/wish-seats";
import { apiPost, IdentityApiError, startVerification } from "@/components/identity/identity-api";
import { saveStartedPurpose } from "@/components/identity/identity-purpose";
import type { ApiSessionSeats } from "@/server/api-contract/catalog";
import { toSeatView } from "@/server/seats/seat-adapter";
import type { OrderView } from "@/server/booking/order-read";
import { saveTransferRecovery, transferOrderHref } from "./transfer-links";
import { formatMmSs, useServerCountdown } from "./use-server-countdown";

const button = "inline-flex min-h-12 items-center justify-center rounded-[0.25rem] bg-btn px-5 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-btn-hover disabled:cursor-not-allowed disabled:bg-wash disabled:text-char-3";
const outlineButton = "inline-flex min-h-11 items-center justify-center rounded-[0.25rem] border border-rule px-3 text-sm font-medium text-char hover:border-char-3";
const input = "w-full rounded border border-rule px-3 py-3 aria-invalid:border-red-700";
const support = "/policies/support";
const testAccount = "000-0000-0000";
const emptyDraft = { name: "", phone: "", payer: "", different: false };
type Draft = typeof emptyDraft;
type TransferOrder = OrderView & { viewer: { purpose: "BOOKING" | "LOOKUP" | "ORDER_ACCESS" } };
type Selection = { startsAt: string; seats: NonNullable<ReturnType<typeof readWish>>["seats"]; key: string };

function message(error: unknown) {
  return error instanceof IdentityApiError ? error.message : "연결을 확인한 뒤 다시 시도해 주세요.";
}

function draftKey(key: string) {
  return `nazir.transfer.draft.${key}`;
}

function readDraft(key: string): Draft {
  try {
    const storageKey = draftKey(key);
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (saved && Date.now() - saved.at < 10 * 60_000 && typeof saved.draft?.name === "string" &&
        typeof saved.draft.phone === "string" && typeof saved.draft.payer === "string" && typeof saved.draft.different === "boolean") {
      return saved.draft;
    }
    sessionStorage.removeItem(storageKey);
  } catch {}
  return emptyDraft;
}

export function ManualTransferCheckout({ sessionId, orderId }: { sessionId: string; orderId: string }) {
  return orderId ? <TransferStatus key={orderId} orderId={orderId} /> : <TransferContact key={sessionId} sessionId={sessionId} />;
}

function TransferContact({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [errors, setErrors] = useState<Partial<Record<"name" | "phone" | "payer", string>>>({});
  const [notice, setNotice] = useState("");
  const [recovery, setRecovery] = useState<"seats" | "login" | "retry" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const seatsHref = sessionId ? `/booking/seats?session=${encodeURIComponent(sessionId)}` : "/booking";

  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      const wish = sessionId ? readWish(sessionId) : null;
      if (!wish?.seats.length) {
        setNotice("저장된 좌석을 찾을 수 없습니다. 좌석을 다시 선택해 주세요.");
        setRecovery("seats");
        return;
      }
      try {
        const res = await fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/seats`, { cache: "no-store", signal: controller.signal });
        if (res.status === 404) {
          setNotice("이 회차의 좌석을 확인할 수 없습니다. 회차를 다시 확인해 주세요.");
          setRecovery("seats");
          return;
        }
        if (!res.ok) throw new Error();
        const map = await res.json() as ApiSessionSeats;
        const current = new Map(map.seats.map(toSeatView).map(seat => [seat.sessionSeatId, seat]));
        const changed = wish.seats.filter(seat => {
          const latest = current.get(seat.id);
          return latest?.state !== "AVAILABLE" || latest.price !== seat.price || latest.label !== seat.label;
        });
        if (controller.signal.aborted) return;
        if (!map.session.sellable || changed.length) {
          setNotice(changed.length ? `${changed.map(seat => seat.label).join(", ")}의 판매 상태 또는 정보가 바뀌었습니다. 좌석을 다시 확인해 주세요.` : "현재 이 회차를 예매할 수 없습니다.");
          setRecovery("seats");
          return;
        }
        setSelection({ startsAt: map.session.startsAt, seats: wish.seats, key: wish.key });
        setDraft(readDraft(wish.key));
      } catch {
        if (!controller.signal.aborted) {
          setNotice("좌석 정보를 불러오지 못했습니다. 연결을 확인해 주세요.");
          setRecovery("retry");
        }
      }
    }
    const timer = window.setTimeout(() => void check(), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, sessionId]);

  function update(value: Partial<Draft>) {
    const next = { ...draft, ...value };
    setDraft(next);
    if (!selection) return;
    try {
      sessionStorage.setItem(draftKey(selection.key), JSON.stringify({ draft: next, at: Date.now() }));
    } catch {}
  }

  async function submit() {
    if (!selection || submitting.current) return;
    const name = draft.name.trim();
    const phone = draft.phone.trim();
    const payer = draft.different ? draft.payer.trim() : name;
    const invalid: typeof errors = {};
    if (!name) invalid.name = "예매자 이름을 입력해 주세요.";
    if (!/^[0-9 -]+$/.test(phone) || !/^01[0-9]{8,9}$/.test(phone.replace(/[ -]/g, ""))) invalid.phone = "휴대전화 번호를 확인해 주세요.";
    if (!payer && draft.different) invalid.payer = "송금에 사용할 입금자명을 입력해 주세요.";
    setErrors(invalid);
    if (Object.keys(invalid).length) {
      document.getElementById(`transfer-${Object.keys(invalid)[0]}`)?.focus();
      return;
    }

    submitting.current = true;
    setBusy(true);
    setNotice("");
    setRecovery(null);
    try {
      const result = await apiPost<{ orderId: string; paymentMode: string }>("/manual-transfer/orders", {
        sessionId,
        sessionSeatIds: selection.seats.map(seat => seat.id),
        customerName: name,
        customerPhone: phone,
        depositSenderName: payer,
      }, { "Idempotency-Key": selection.key });
      if (!result?.orderId || result.paymentMode !== "MANUAL_TRANSFER") throw new Error();
      try {
        sessionStorage.removeItem(draftKey(selection.key));
        sessionStorage.setItem(`nazir.transfer.payer.${result.orderId}`, JSON.stringify({ payer, at: Date.now() }));
      } catch {}
      clearWishSeats();
      router.replace(transferOrderHref(result.orderId));
    } catch (error) {
      if (error instanceof IdentityApiError) {
        if (error.code === "ACTIVE_ORDER_EXISTS" && typeof error.details.activeOrderId === "string") {
          router.replace(transferOrderHref(error.details.activeOrderId));
          return;
        }
        if (error.code === "SEAT_UNAVAILABLE") setRecovery("seats");
        if (error.status === 401 || error.status === 403 || error.code === "IDENTITY_SESSION_TIME_INSUFFICIENT") setRecovery("login");
      }
      setNotice(message(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (!selection) return <section className="grid gap-4">
    <p role={notice ? "alert" : "status"}>{notice || "선택한 좌석을 확인하고 있습니다."}</p>
    {recovery === "seats" && <Link href={seatsHref}>좌석 다시 선택</Link>}
    {recovery === "retry" && <button className={button} onClick={() => { setNotice(""); setRecovery(null); setAttempt(value => value + 1); }}>좌석 다시 확인</button>}
  </section>;

  return <form className="grid gap-5" noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
    <h1 className="text-2xl font-bold">예매자 정보 입력</h1>
    <div className="grid gap-2 border-y border-rule py-4">
      <p>{fullFmt.format(new Date(selection.startsAt))}</p>
      <p>{selection.seats.length}석 · {selection.seats.map(seat => seat.label).join(", ")}</p>
      <p className="font-semibold">{formatWon(selection.seats.reduce((sum, seat) => sum + seat.price, 0))}</p>
      <p className="text-sm text-char-2">주문을 생성하면 좌석이 확보되고 입금 시간이 시작됩니다.</p>
    </div>
    <fieldset className="grid gap-4" disabled={busy}>
      <div className="grid gap-1">
        <label htmlFor="transfer-name">예매자 이름</label>
        <input id="transfer-name" className={input} required autoComplete="name" maxLength={100} value={draft.name} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? "transfer-name-error" : undefined} onChange={event => update({ name: event.target.value })} />
        {errors.name && <p id="transfer-name-error" role="alert">{errors.name}</p>}
      </div>
      <div className="grid gap-1">
        <label htmlFor="transfer-phone">휴대전화 번호</label>
        <input id="transfer-phone" className={input} required type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={16} value={draft.phone} aria-invalid={Boolean(errors.phone)} aria-describedby="transfer-phone-hint" onChange={event => update({ phone: event.target.value })} />
        <p id="transfer-phone-hint" className="text-sm text-char-2" role={errors.phone ? "alert" : undefined}>{errors.phone || "예: 010-1234-5678. 하이픈 없이도 입력할 수 있습니다."}</p>
      </div>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={draft.different} onChange={event => update({ different: event.target.checked })} /> 입금자명이 달라요
      </label>
      {draft.different && <div className="grid gap-1">
        <label htmlFor="transfer-payer">입금자명</label>
        <input id="transfer-payer" className={input} required maxLength={100} value={draft.payer} aria-invalid={Boolean(errors.payer)} aria-describedby={errors.payer ? "transfer-payer-error" : undefined} onChange={event => update({ payer: event.target.value })} />
        {errors.payer && <p id="transfer-payer-error" role="alert">{errors.payer}</p>}
      </div>}
    </fieldset>
    <p className="text-sm text-char-2">테스트용 가상 이름과 번호를 입력해 주세요.</p>
    {notice && <p role="alert">{notice}</p>}
    {recovery === "login" ? <Link className={button} href="/booking/verify">카카오 로그인 다시 하기</Link> : <button className={button} disabled={busy || recovery === "seats"}>{busy ? "주문 생성 중…" : "주문 생성하고 입금 안내 보기"}</button>}
    <Link className="underline" href={seatsHref}>좌석 다시 선택</Link>
    {notice && <Link className="underline" href="/orders">내 예매에서 주문 확인</Link>}
  </form>;
}

function TransferStatus({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<TransferOrder | null>(null);
  const [notice, setNotice] = useState("");
  const [reportNotice, setReportNotice] = useState("");
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const submitting = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let pending = false;
    let delay = 5000;
    async function load() {
      if (controller.signal.aborted || pending) return;
      pending = true;
      window.clearTimeout(timer);
      try {
        const response = await fetch(`/api/v1/orders/${encodeURIComponent(orderId)}`, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setOrder(null);
          setDenied(true);
          setNotice("이 주문을 확인할 수 없습니다. 예매에 사용한 카카오 계정으로 내 예매를 확인해 주세요.");
          return;
        }
        if (!response.ok) throw new Error();
        const result = await response.json() as TransferOrder;
        if (controller.signal.aborted) return;
        if (result.paymentMode !== "MANUAL_TRANSFER" || result.orderId !== orderId) {
          setOrder(null);
          setDenied(true);
          setNotice("계좌이체 주문을 찾을 수 없습니다.");
          return;
        }
        setOrder(result);
        setDenied(false);
        setNotice("");
        if (result.status !== "PENDING") return;
        delay = 5000;
      } catch {
        if (controller.signal.aborted) return;
        setNotice("주문 상태를 갱신하지 못했습니다. 연결을 확인해 주세요.");
        delay = Math.min(delay * 2, 60_000);
      } finally {
        pending = false;
      }
      if (document.visibilityState === "visible") timer = window.setTimeout(() => void load(), delay);
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
      else window.clearTimeout(timer);
    };
    timer = window.setTimeout(() => void load(), 0);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [orderId, refresh]);

  async function report() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setReportNotice("");
    try {
      if (order?.viewer.purpose !== "BOOKING") {
        const result = await startVerification("BOOKING", true);
        saveTransferRecovery(orderId);
        saveStartedPurpose("BOOKING");
        window.location.assign(result.launch.url);
        return;
      }
      await apiPost(`/manual-transfer/orders/${encodeURIComponent(orderId)}/report`, {});
    } catch (error) {
      setReportNotice(message(error));
    } finally {
      submitting.current = false;
      setBusy(false);
      setRefresh(value => value + 1);
    }
  }

  return <div className="grid gap-6 md:gap-8">
    {notice && <p role="alert" className="border-l-2 border-char bg-wash px-4 py-3 text-sm text-char-2">{notice}{order && " 아래는 마지막으로 확인한 주문 정보입니다."}</p>}
    {reportNotice && order?.transferPhase !== "REPORTED" && <p role="alert">{reportNotice}</p>}
    {notice && !denied && <button className="justify-self-start underline" onClick={() => setRefresh(value => value + 1)}>주문 상태 다시 확인</button>}
    {order && <TransferDetails order={order} busy={busy} stale={Boolean(notice)} report={() => void report()} refresh={() => setRefresh(value => value + 1)} />}
    {!order && !notice && <p role="status">주문 정보를 확인하고 있습니다.</p>}
    <Link className={outlineButton} href="/orders">내 예매 확인</Link>
  </div>;
}

function TransferDetails({ order, busy, stale, report, refresh }: { order: TransferOrder; busy: boolean; stale: boolean; report: () => void; refresh: () => void }) {
  const remaining = useServerCountdown(order.depositDueAt ?? order.holdExpiresAt, order.serverNow);
  const reporting = useServerCountdown(order.holdExpiresAt, order.serverNow);
  const pending = order.status === "PENDING";
  const reported = pending && order.transferPhase === "REPORTED";
  const canReport = pending && !reported && (reporting ?? 0) > 0;
  const deposit = canReport && order.transferPhase === "DEPOSIT_OPEN" && (remaining ?? 0) > 0;
  const expired = order.status === "EXPIRED" || (pending && !reported && reporting === 0);
  const [feedback, setFeedback] = useState("");
  const [payer, setPayer] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const key = `nazir.transfer.payer.${order.orderId}`;
        const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
        if (saved && Date.now() - saved.at < 20 * 60_000 && typeof saved.payer === "string") setPayer(saved.payer);
        else sessionStorage.removeItem(key);
      } catch {}
    }, 0);
    return () => window.clearTimeout(timer);
  }, [order.orderId]);

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(`${label} 복사 완료`);
    } catch {
      setFeedback(`${label}을 복사할 수 없습니다. 화면에서 확인해 주세요.`);
    }
  }

  const title = order.status === "PAID" ? "예매 확정"
    : reported ? "입금 확인 중"
    : deposit ? "계좌이체 안내"
    : canReport ? "입금 종료 · 신고 가능"
    : expired ? "예매 기한 만료"
    : order.status === "CANCELED" ? "예매 취소"
    : order.status === "REFUNDED" ? "환불 완료"
    : pending && reporting === null ? "입금 기한 확인 중"
    : "운영팀 확인 필요";

  return <>
    <section className="grid gap-3 border-t-2 border-char pt-6">
      <h2 className="text-2xl font-bold tracking-[-0.02em] text-char">{title}</h2>
      {deposit && <p className="text-sm leading-relaxed text-char-2">아래 입금 정보를 확인해 주세요. 테스트 환경에서는 실제 송금 없이 입금완료 신고를 진행합니다. 신고만으로 예매가 확정되지는 않습니다.</p>}
      {reported && <div role="status" className="grid gap-2">
        <p className="font-semibold text-char">입금 신고가 접수되었습니다.</p>
        <p className="text-sm leading-relaxed text-char-2">{stale ? "마지막으로 확인한 상태입니다. 연결을 확인한 뒤 현재 상태를 다시 확인해 주세요." : "운영팀이 입금 내역을 확인한 뒤 예매가 확정됩니다. 확인이 끝날 때까지 선택하신 좌석은 보호됩니다."}</p>
      </div>}
    </section>
    {reported && <section aria-label="예매 진행 상황" className="grid gap-4 rounded border border-rule p-4 md:p-5">
      <h3 className="text-sm font-bold text-char">예매 진행 상황</h3>
      <ol className="grid gap-3 text-sm">
        {["주문 접수 완료", "입금 신고 완료", "관리자 입금 확인", "예매 확정 및 티켓 발급"].map((step, index) => <li key={step} aria-current={index === 2 ? "step" : undefined} className="flex items-center gap-3">
          <span aria-hidden className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-semibold ${index < 2 ? "border-char bg-char text-white" : index === 2 ? "border-char text-char" : "border-rule text-char-3"}`}>{index < 2 ? "✓" : index + 1}</span>
          <span className={index === 2 ? "font-bold text-char" : index === 3 ? "text-char-3" : "text-char-2"}>{step}</span>
          {index === 2 && <span className="ml-auto shrink-0 text-xs font-semibold text-char">{stale ? "마지막 확인 상태" : "진행 중"}</span>}
        </li>)}
      </ol>
      {order.depositReportedAt && <p className="border-t border-rule pt-3 text-xs text-char-2">신고 접수 {fullFmt.format(new Date(order.depositReportedAt))}</p>}
      <div className="grid gap-2 border-l-2 border-char bg-wash px-4 py-3 text-sm leading-relaxed">
        <p className="font-semibold text-char">다시 송금하거나 신고할 필요가 없습니다.</p>
        <p className="text-char-2">이 화면을 닫아도 괜찮습니다. 같은 카카오 계정으로 내 예매에 들어오면 현재 상태를 확인할 수 있습니다. 예매가 확정되면 티켓을 확인할 수 있습니다.</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-char-3">마지막 확인 {timeFmt.format(new Date(order.serverNow))}</span>
        <button type="button" className={outlineButton} onClick={refresh}>현재 상태 확인</button>
      </div>
      <Link className="justify-self-start text-sm text-char underline underline-offset-4" href={support}>입금 확인 관련 문의 안내</Link>
    </section>}
    <section aria-label="주문 내역" className="grid gap-3 border-y border-rule py-4">
      <h3 className="text-sm font-bold text-char">주문 내역</h3>
      <p className="font-medium text-char">{order.showTitle}</p>
      <p className="text-sm text-char-2">{fullFmt.format(new Date(order.startsAt))}</p>
      <p className="break-words text-sm text-char-2">{order.items.length}석 · {order.items.map(item => item.seatLabel).join(", ")}</p>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-rule pt-3">
        <p className="text-xs text-char-3">예매 번호 {order.orderNumber}</p>
        <p className="text-xl font-bold tabular-nums text-char">{formatWon(order.totalAmount)}</p>
      </div>
    </section>
    {deposit && <section aria-label="계좌 정보" className="grid gap-3 rounded border border-rule p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3"><div className="grid gap-1"><p className="text-sm text-char-2">입금 가능 시간</p><p className="text-xs text-char-3">{timeFmt.format(new Date(order.depositDueAt ?? order.holdExpiresAt))}까지</p></div><strong role="timer" className="text-2xl font-bold tabular-nums text-char">{formatMmSs(remaining!)}</strong></div>
      <p className="text-sm font-semibold text-char">가상 계좌 · 실제 송금 금지</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt>은행</dt><dd>테스트 은행</dd>
        <dt>계좌번호</dt><dd className="select-all">{testAccount}</dd>
        <dt>예금주</dt><dd>나지르 테스트</dd>
        {payer && <><dt>입금자명</dt><dd>{payer}</dd></>}
      </dl>
      <div className="grid grid-cols-2 gap-2">
        <button className={outlineButton} onClick={() => void copy(testAccount, "계좌번호")}>계좌번호 복사</button>
        <button className={outlineButton} onClick={() => void copy(String(order.totalAmount), "입금 금액")}>입금 금액 복사</button>
      </div>
      <p role="status" className="min-h-5 text-xs text-char-2">{feedback}</p>
    </section>}
    {!deposit && canReport && <p>새로 송금하지 마세요. 이미 입금했다면 {timeFmt.format(new Date(order.holdExpiresAt))}까지 신고해 주세요. 남은 시간 <strong className="tabular-nums">{formatMmSs(reporting!)}</strong></p>}
    {canReport && <div className="grid gap-2">
      <p className="text-sm text-char-2">이 테스트에서는 가상 입금으로 신고합니다. 관리자 확인 후 예매가 확정됩니다.</p>
      <button className={button} disabled={busy} onClick={report}>{busy ? "처리 중…" : order.viewer.purpose === "BOOKING" ? "입금완료 신고" : "카카오 로그인하고 신고 계속하기"}</button>
    </div>}
    {expired && <div className="grid gap-2">
      <p>입금 및 신고 기한이 종료되었습니다. 이미 송금했다면 예매 번호와 함께 문의해 주세요.</p>
      <Link className="underline" href={support}>고객 문의 안내</Link>
      <Link className="underline" href="/booking">다시 예매하기</Link>
    </div>}
    {title === "운영팀 확인 필요" && <Link className="underline" href={support}>고객 문의 안내</Link>}
    {order.status === "PAID" && <Link className={button} href={`/orders/${encodeURIComponent(order.orderId)}`}>예매 확인서 및 티켓 보기</Link>}
  </>;
}

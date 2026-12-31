"use client";
import { useContext } from "react";
import { CountContext, count as countStep, sendCount } from "@/components/site/kpi";

import { CustomerLoading } from "@/components/site/customer-loading";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatWon, fullFmt, timeFmt } from "@/components/booking/format";
import { clearWishSeats, readWish } from "@/components/booking/wish-seats";
import { apiPost, IdentityApiError, startVerification } from "@/components/identity/identity-api";
import { saveStartedPurpose } from "@/components/identity/identity-purpose";
import type { ApiSessionSeats } from "@/server/api-contract/catalog";
import { toSeatView } from "@/server/seats/seat-adapter";
import { OrderSeatMap } from "@/components/seats/order-seat-map";
import type { OrderView } from "@/server/booking/order-read";
import { saveTransferRecovery, transferOrderHref } from "./transfer-links";
import { OrderSourceSurvey } from "./order-source-survey";
import { SURVEY_VERSION } from "@/shared/order-source-survey";
import { formatMmSs, useServerCountdown } from "./use-server-countdown";
import { quoteLaunchDiscount, DISCOUNT_INFO, SPECIAL_DISCOUNTS, PARTNER_CHURCHES, REGULAR_PRICE, SPECIAL_PRICE, validFamilyMemberName, type SpecialDiscount } from "@/shared/launch-discounts";
import { LAUNCH_POLICY_VERSION, POLICY_ACKNOWLEDGEMENTS, NAZIR_AGE_RATING } from "@/shared/launch-policy";

const button = "inline-flex min-h-12 items-center justify-center rounded-[0.25rem] bg-btn px-5 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-btn-hover disabled:cursor-not-allowed disabled:bg-wash disabled:text-char-3";
const outlineButton = "inline-flex min-h-11 items-center justify-center rounded-[0.25rem] border border-rule px-3 text-sm font-medium text-char hover:border-char-3";
const input = "w-full rounded-lg border border-rule bg-paper px-4 py-3 text-base focus:border-char focus:outline-none aria-invalid:border-red-700";
const support = "/policies/support";
// Public receiving-account details, configured only for the Production build.
const bankName = process.env.NEXT_PUBLIC_NAZIR_RECEIVING_BANK;
const accountNumber = process.env.NEXT_PUBLIC_NAZIR_RECEIVING_ACCOUNT;
const accountHolder = process.env.NEXT_PUBLIC_NAZIR_RECEIVING_HOLDER;
const liveAccount = Boolean(bankName?.trim() && accountNumber && /^[0-9-]{8,30}$/.test(accountNumber) && accountHolder?.trim());
const productionBuild = process.env.NEXT_PUBLIC_VERCEL_ENV === "production";
const receivingAccount = liveAccount ? accountNumber! : productionBuild ? "" : "000-0000-0000";
const emptyDraft = { name: "", phone: "", payer: "", different: false };
type Draft = typeof emptyDraft;
type TransferOrder = OrderView & { viewer: { purpose: "BOOKING" | "LOOKUP" | "ORDER_ACCESS" } };
type Selection = { startsAt: string; seats: (NonNullable<ReturnType<typeof readWish>>["seats"][number] & { seatKey?: string })[]; key: string };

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
  const [discount,setDiscount] = useState<SpecialDiscount | null>(null);
  const [familyMemberName, setFamilyMemberName] = useState("");
  const [pendingFamilyMemberName, setPendingFamilyMemberName] = useState("");
  const [discountOpen,setDiscountOpen] = useState(false);
  const [pendingDiscount,setPendingDiscount] = useState<SpecialDiscount | null>(null);
  const discountDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = discountDialog.current; if (discountOpen && dialog && !dialog.open) dialog.showModal(); else if (!discountOpen && dialog?.open) dialog.close(); }, [discountOpen]);
  const [now,setNow] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const [contactConfirmed, setContactConfirmed] = useState(false);
  const [accepted, setAccepted] = useState({ terms: false, privacy: false, guardian: false });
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
        setSelection({ startsAt: map.session.startsAt, seats: wish.seats.map(seat => ({ ...seat, seatKey: current.get(seat.id)?.svgSeatId ?? undefined })), key: wish.key });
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
    setContactConfirmed(false);
    if (!selection) return;
    try {
      sessionStorage.setItem(draftKey(selection.key), JSON.stringify({ draft: next, at: Date.now() }));
    } catch {}
  }

  const quote = quoteLaunchDiscount({ nowMs: now, seatCount: selection?.seats.length ?? 1, requested: discount, evidenceAcknowledged: true, familyMemberName });
  const readyToSubmit = Boolean(selection && now && draft.name.trim() && /^[0-9 -]+$/.test(draft.phone.trim()) && /^01[0-9]{8,9}$/.test(draft.phone.trim().replace(/[ -]/g, "")) && (!draft.different || draft.payer.trim()) && contactConfirmed && accepted.terms && accepted.privacy && accepted.guardian);
  async function submit() {
    if (!selection || !now || submitting.current) return;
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

    if (!contactConfirmed) {
      setNotice("예매자 이름, 휴대전화 번호와 입금자명을 다시 확인해 주세요.");
      document.getElementById("contact-confirmed")?.focus();
      return;
    }

    if (!accepted.terms || !accepted.privacy || !accepted.guardian) {
      setNotice("예매 전 필수 확인 및 동의 항목을 모두 확인해 주세요.");
      document.getElementById("policy-terms")?.focus();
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
        policyAcceptance: { version: LAUNCH_POLICY_VERSION, ...accepted },
        discount: { requested: discount, evidenceAcknowledged: Boolean(discount), expectedTotal: quote.totalAmount, ...(discount === "NAZIR_FAMILY" ? { familyMemberName: familyMemberName.trim() } : {}) },
      }, { "Idempotency-Key": selection.key });
      if (!result?.orderId || result.paymentMode !== "MANUAL_TRANSFER") throw new Error();
      try {
        sessionStorage.removeItem(draftKey(selection.key));
        sessionStorage.setItem(`nazir.transfer.payer.${result.orderId}`, JSON.stringify({ payer, at: now }));
      } catch {}
      countStep("order");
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
    {notice ? <p role="alert">{notice}</p> : <CustomerLoading label="선택한 좌석을 확인하는 중"/>}
    {recovery === "seats" && <Link href={seatsHref}>좌석 다시 선택</Link>}
    {recovery === "retry" && <button className={button} onClick={() => { setNotice(""); setRecovery(null); setAttempt(value => value + 1); }}>좌석 다시 확인</button>}
  </section>;

  const total = quote.totalAmount;
  return <form className="grid gap-6" noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className="grid gap-2 border-b border-rule pb-5">
      <Link className="justify-self-start text-sm text-char-2 underline underline-offset-4" href={seatsHref}>← 좌석 선택</Link>
      <h1 className="text-2xl font-bold tracking-tight md:text-3xl">예매자 정보 입력</h1>
      <p className="text-sm text-char-2">선택한 좌석을 확인하고 예매에 필요한 정보를 입력해 주세요.</p>
    </div>
    <div className="grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)] md:gap-10">
    <aside aria-label="선택 좌석 및 주문 요약" className="grid gap-3 rounded border border-rule p-4 md:order-2 md:sticky md:top-24 md:p-5">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold text-char">선택한 좌석</h2><Link href={seatsHref} className="text-sm text-char-2 underline underline-offset-4">좌석 변경</Link></div>
      <p className="text-sm font-medium">{fullFmt.format(new Date(selection.startsAt))}</p>
      <OrderSeatMap items={selection.seats} selected />
      <div className="flex flex-wrap gap-2">{selection.seats.map(seat => <span key={seat.id} className="rounded-sm border border-rule px-2 py-1 text-sm font-medium">{seat.label}</span>)}</div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-rule pt-3"><span className="text-sm text-char-2">총 예매 금액 · {selection.seats.length}석</span><strong className="text-xl tabular-nums">{formatWon(total)}</strong></div>
    </aside>
    <div className="grid min-w-0 gap-4 md:order-1">
    <fieldset className="grid gap-4" disabled={busy}>
      <div className="grid gap-1 text-sm leading-relaxed text-char-2">
        <p>이름과 연락처는 별도로 인증하지 않습니다.</p>
      </div>
      <div className="grid gap-1">
        <label htmlFor="transfer-name">예매자 이름</label>
        <input id="transfer-name" className={input} required autoComplete="name" maxLength={100} value={draft.name} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? "transfer-name-error" : undefined} onChange={event => update({ name: event.target.value })} />
        {errors.name && <p id="transfer-name-error" role="alert">{errors.name}</p>}
      </div>
      <div className="grid gap-1">
        <label htmlFor="transfer-phone">휴대전화 번호</label>
        <input id="transfer-phone" className={input} required type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={16} value={draft.phone} aria-invalid={Boolean(errors.phone)} aria-describedby="transfer-phone-hint" onChange={event => update({ phone: event.target.value })} />
        <p id="transfer-phone-hint" className="text-sm text-char-2" role={errors.phone ? "alert" : undefined}>{errors.phone || "하이픈 없이 입력할 수 있습니다."}</p>
      </div>
      <button type="button" aria-expanded={draft.different} className="justify-self-end py-2 text-sm text-char-2 underline underline-offset-4" onClick={()=>update({different:!draft.different})}>{draft.different?"예매자명과 동일해요":"입금자명이 달라요"} <span aria-hidden>{draft.different?"⌃":"⌄"}</span></button>
      {draft.different && <div className="grid gap-1">
        <label htmlFor="transfer-payer">입금자명</label>
        <input id="transfer-payer" className={input} required maxLength={100} value={draft.payer} aria-invalid={Boolean(errors.payer)} aria-describedby={errors.payer ? "transfer-payer-error" : undefined} onChange={event => update({ payer: event.target.value })} />
        {errors.payer && <p id="transfer-payer-error" role="alert">{errors.payer}</p>}
      </div>}
      <section className="grid gap-3 rounded-lg bg-wash p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold"><svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3h.01"/></svg>입력하신 정보를 확인해 주세요</h3>
        <p className="text-xs leading-relaxed text-char-2">연락처가 잘못되면 티켓 및 공연 안내를 받지 못할 수 있습니다.</p>
        <dl className="grid gap-2 border-y border-rule py-3 text-sm">{[["예매자",draft.name],["휴대전화",draft.phone],["입금자명",draft.different?draft.payer:draft.name]].map(([label,value])=><div key={label} className="flex justify-between gap-3"><dt className="text-char-2">{label}</dt><dd className="break-all text-right font-semibold">{value.trim()||"미입력"}</dd></div>)}</dl>
        <label className="flex min-h-10 items-center gap-3 text-sm font-medium"><input id="contact-confirmed" type="checkbox" required checked={contactConfirmed} className="peer sr-only" onChange={event=>setContactConfirmed(event.target.checked)}/><span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full border border-neutral-400 peer-checked:border-char peer-checked:bg-char peer-checked:text-white text-transparent peer-focus-visible:ring-2"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 12 4 4 8-8"/></svg></span>위 정보가 모두 정확합니다.</label>
      </section>
    </fieldset>
    <section className="grid gap-4 border-t border-rule pt-5">
      <h2 className="text-lg font-bold">할인 혜택</h2>
      {quote.kind === "EARLY_BIRD" || quote.kind === "GROUP" ? <div className="flex items-center justify-between gap-3"><span className="font-medium">{quote.kind === "EARLY_BIRD" ? "얼리버드 할인" : "다인 할인"}</span><strong className="tabular-nums">−{formatWon(quote.discountAmount)}</strong></div> : <>
        <button type="button" disabled={busy} className="flex min-h-14 items-center justify-between gap-3 rounded border border-rule px-4 text-left" onClick={()=>{setPendingDiscount(discount);setPendingFamilyMemberName(familyMemberName);setDiscountOpen(true);}}>
          <span className="font-medium">{discount ? DISCOUNT_INFO[discount].label : "할인 혜택 선택"}</span><span className="flex items-center gap-3 text-sm">{discount && <strong>−{formatWon(quote.discountAmount)}</strong>}<span aria-hidden>›</span></span>
        </button>
        {discount === "NAZIR_FAMILY" ? <p className="text-sm text-char-2">나지르 팀원 · {familyMemberName}</p> : discount && <p className="text-sm leading-relaxed text-char-2">티켓 수령 시 지참: {DISCOUNT_INFO[discount].evidence}</p>}
        {discount && <button type="button" disabled={busy} className="justify-self-end text-xs text-char-2 underline underline-offset-4" onClick={()=>{setDiscount(null);setFamilyMemberName("");}}>적용 취소</button>}
        <dialog ref={discountDialog} onCancel={()=>setDiscountOpen(false)} onClose={()=>setDiscountOpen(false)} aria-labelledby="discount-title" className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[90dvh] w-full max-w-lg overflow-hidden rounded-t-2xl bg-paper p-0 text-char backdrop:bg-black/50 sm:inset-0 sm:m-auto sm:rounded-xl">
          <div className="flex max-h-[90dvh] flex-col">
            <div className="grid shrink-0 gap-3 px-5 pt-5 pb-3">
            <div className="mx-auto h-1 w-8 rounded-full bg-rule sm:hidden" aria-hidden/>
            <div className="flex items-center justify-between"><h2 id="discount-title" className="text-xl font-bold">할인 혜택</h2><button type="button" aria-label="닫기" className="size-10 text-2xl" onClick={()=>setDiscountOpen(false)}>×</button></div>
            <div className="grid gap-2 rounded-lg bg-wash p-3"><div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">할인 티켓 · 1인</span><div className="grid text-right"><span className="text-xs text-char-3 line-through">{formatWon(REGULAR_PRICE)}</span><strong className="text-xl tabular-nums">{formatWon(SPECIAL_PRICE)}</strong></div></div><p className="border-t border-rule pt-2 text-xs text-char-2">본인 및 동반 2인 (최대 3매) · 중복 할인 불가</p></div><p className="text-sm font-medium">해당하는 할인 혜택을 선택해 주세요.</p></div>
            <div className="grid min-h-0 divide-y divide-rule overflow-y-scroll overscroll-contain px-5 py-2 [scrollbar-width:thin] [scrollbar-color:#a3a3a3_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-neutral-400">
            {SPECIAL_DISCOUNTS.map(k => <div key={k} className={`grid gap-2 px-2 py-3 ${pendingDiscount===k?"bg-wash":"bg-paper"}`}>
              <button type="button" aria-pressed={pendingDiscount===k} className="grid gap-1 text-left" onClick={()=>{setPendingDiscount(k);}}>
                <span className="flex items-center justify-between gap-2 text-sm font-semibold">{DISCOUNT_INFO[k].label}<svg aria-hidden viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="9"/>{pendingDiscount===k&&<circle cx="12" cy="12" r="5" fill="currentColor"/>}</svg></span>
                <span className="text-xs leading-relaxed text-char-2">{DISCOUNT_INFO[k].eligibility}</span>
              </button>
              {k==="PARTNER_CHURCH" && <details className="text-xs text-char-2"><summary className="cursor-pointer underline underline-offset-4">협력 교회 명단 보기</summary><ul className="mt-2 grid gap-1">{PARTNER_CHURCHES.map(c=><li key={c}>{c}</li>)}</ul></details>}
              {pendingDiscount===k && (k==="NAZIR_FAMILY" ? <div className="grid gap-2 border-t border-rule pt-3 text-sm"><label htmlFor="discount-family-name" className="font-medium">나지르 팀원 성명 (필수)</label><input id="discount-family-name" className={input} maxLength={100} value={pendingFamilyMemberName} placeholder="배우 또는 스태프 성명" onChange={event=>setPendingFamilyMemberName(event.target.value)}/><p className="text-xs leading-relaxed text-char-2">가족인 나지르 팀원(배우 또는 스태프)의 성명을 입력해 주세요. 할인 대상 확인을 위해 운영팀이 확인합니다.</p></div> : <div className="grid gap-2 border-t border-rule pt-3 text-xs leading-relaxed"><p>현장 증빙: {DISCOUNT_INFO[k].evidence}</p><p className="text-char-2">티켓 수령 시 할인 대상자 본인의 증빙 자료를 반드시 지참해 주세요.</p></div>)}
            </div>)}
            <button type="button" aria-pressed={!pendingDiscount} className="flex min-h-12 items-center justify-between px-2 text-sm" onClick={()=>setPendingDiscount(null)}>할인 적용 안 함<span aria-hidden>{!pendingDiscount?"●":"○"}</span></button>
            </div><div className="grid shrink-0 gap-3 border-t border-rule bg-paper px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="flex items-center justify-between gap-2"><span className="text-sm">최종 결제 금액</span><div className="grid text-right">{pendingDiscount && <span className="text-xs text-char-3 line-through">{formatWon(quote.regularTotal)}</span>}<strong className="text-xl tabular-nums">{formatWon(selection.seats.length*(pendingDiscount?SPECIAL_PRICE:REGULAR_PRICE))}</strong></div></div>
              <button type="button" className={button} disabled={pendingDiscount==="NAZIR_FAMILY" && !validFamilyMemberName(pendingFamilyMemberName)} onClick={()=>{setDiscount(pendingDiscount);setFamilyMemberName(pendingDiscount==="NAZIR_FAMILY"?pendingFamilyMemberName.trim():"");setDiscountOpen(false);}}>{pendingDiscount?`${formatWon(selection.seats.length*(REGULAR_PRICE-SPECIAL_PRICE))} 할인 적용`:"할인 없이 예매하기"}</button>
            </div>
          </div>
        </dialog>
      </>}
      <div className="grid gap-3 border-t border-rule pt-4 text-sm">
        <h2 className="text-lg font-bold">결제 금액</h2>
        <div className="flex justify-between"><span>티켓 금액 ({selection.seats.length}매)</span><span>{formatWon(quote.regularTotal)}</span></div>
        {quote.discountAmount>0 && <div className="flex justify-between"><span>할인 금액</span><span>−{formatWon(quote.discountAmount)}</span></div>}
        <div className="flex items-center justify-between border-t border-rule pt-3 font-bold"><span>최종 입금 금액</span><div className="grid text-right">{quote.discountAmount>0 && <span className="text-xs font-normal text-char-3 line-through">{formatWon(quote.regularTotal)}</span>}<strong className="text-xl tabular-nums">{formatWon(total)}</strong></div></div>
      </div>
    </section>
    <fieldset className="grid gap-2" disabled={busy}>
      <legend className="mb-3 text-lg font-bold text-char">예매 전 확인해 주세요</legend>
      <div className="grid gap-1 rounded-md bg-wash p-3 text-sm"><strong>{NAZIR_AGE_RATING}</strong><span className="text-xs text-char-2">8세 미만 입장 불가</span></div>
      <label className="flex min-h-11 items-center gap-3 border-b border-rule pb-3 font-semibold">
        <input type="checkbox" checked={POLICY_ACKNOWLEDGEMENTS.every(({key})=>accepted[key])} onChange={event=>{const checked=event.target.checked;setAccepted(previous=>({...previous,...Object.fromEntries(POLICY_ACKNOWLEDGEMENTS.map(({key})=>[key,checked]))}));}} className="size-5 shrink-0 appearance-none rounded-full border border-neutral-400 bg-paper checked:border-char checked:bg-char checked:bg-[url('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2024%2024%22%3E%3Cpath%20d=%22m6%2012%204%204%208-8%22%20fill=%22none%22%20stroke=%22white%22%20stroke-width=%222%22%20stroke-linecap=%22round%22%20stroke-linejoin=%22round%22/%3E%3C/svg%3E')] checked:bg-center checked:bg-no-repeat focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"/>
        필수 항목 전체 동의
      </label>
      {POLICY_ACKNOWLEDGEMENTS.map(({ key, label }) => <div key={key} className="grid gap-0">
        <div className="flex items-center gap-2">
          <label className="flex min-h-8 flex-1 items-center gap-3 text-sm leading-relaxed">
            <input id={`policy-${key}`} type="checkbox" required checked={accepted[key]} className="size-5 shrink-0 appearance-none rounded-full border border-neutral-400 bg-paper checked:border-char checked:bg-char checked:bg-[url('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2024%2024%22%3E%3Cpath%20d=%22m6%2012%204%204%208-8%22%20fill=%22none%22%20stroke=%22white%22%20stroke-width=%222%22%20stroke-linecap=%22round%22%20stroke-linejoin=%22round%22/%3E%3C/svg%3E')] checked:bg-center checked:bg-no-repeat focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onChange={event => setAccepted(previous => ({ ...previous, [key]: event.target.checked }))}/>
            <span>{key==="terms"?"이용약관 및 취소·환불 규정 동의":key==="privacy"?"개인정보 수집·이용 동의":key==="guardian"?"만 14세 이상 또는 보호자 대리예매 확인":label}</span>
          </label>
        </div>
        <details className="pl-8 text-xs leading-relaxed text-char-2">
          <summary className="cursor-pointer underline underline-offset-4">상세 내용</summary>
          <div className="mt-2 grid gap-2">
          {key === "terms" && <><Link href="/terms" target="_blank" rel="noopener noreferrer" className="underline">이용약관</Link><Link href="/refund-policy" target="_blank" rel="noopener noreferrer" className="underline">취소·환불 규정</Link></>}
          {key === "privacy" && <><p>목적: 예매, 입금 확인, 티켓 발급 및 고객 지원. 항목: 카카오 계정 식별정보, 이름, 휴대전화 번호, 입금자명 및 주문 정보. 공연 종료 후 30일까지 보유(법정 보존 대상 제외). 동의 거부 시 예매할 수 없습니다.</p><Link href="/privacy" target="_blank" rel="noopener noreferrer" className="underline">개인정보처리방침</Link></>}
          {key === "guardian" && <p>만 14세 미만 관객은 법정대리인이 본인의 계정과 연락처로 예매해 주세요.</p>}
          </div>
        </details>
      </div>)}
    </fieldset>
    <section className="grid gap-3 border-t border-rule pt-4 text-sm text-char-2">
      <h3 className="font-semibold text-char">입금 안내</h3>
      <div className="flex items-center gap-3"><svg aria-hidden viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><p>예매 후 <strong className="text-char">10분 이내</strong>에 입금해 주세요.</p></div>
      <div className="flex items-start gap-3"><svg aria-hidden viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg><div className="grid gap-1"><p>입금 후 <strong className="text-char">입금완료 신고</strong>를 해주세요.</p><p className="text-xs">신고 후 운영팀이 입금 내역을 확인합니다.</p></div></div>
    </section>
    {notice && <p role="alert">{notice}</p>}
    {recovery === "login" ? <Link className={button} href="/booking/verify">카카오 로그인 다시 하기</Link> : <button className={button} disabled={busy || !readyToSubmit || recovery === "seats"}>{busy ? "주문 생성 중…" : `${formatWon(total)} · 입금 안내 보기`}</button>}
    {notice && <Link className="underline" href="/orders">내 예매에서 주문 확인</Link>}
    </div>
    </div>
  </form>;
}

function TransferStatus({ orderId }: { orderId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const detailHref = `/orders/${encodeURIComponent(orderId)}`;
  const [order, setOrder] = useState<TransferOrder | null>(null);
  const [notice, setNotice] = useState("");
  const [reportNotice, setReportNotice] = useState("");
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const submitting = useRef(false);
  const [receiptShown, setReceiptShown] = useState(false);
  const receiptOpen = useRef(false);
  const aggregate = useContext(CountContext);
  const surveyEnabled = process.env.NEXT_PUBLIC_NAZIR_SURVEY_ENABLED === "true";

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
        if (result.status === "PAID") {
          if (receiptOpen.current || submitting.current) return;
          if (pathname === detailHref) router.refresh();
          else router.replace(detailHref);
          return;
        }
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
  }, [detailHref, orderId, pathname, refresh, router]);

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
      receiptOpen.current = true;
      setReceiptShown(true);
    } catch (error) {
      setReportNotice(message(error));
    } finally {
      submitting.current = false;
      setBusy(false);
      setRefresh(value => value + 1);
    }
  }

  if (order?.status === "PAID" && !receiptShown) return <CustomerLoading label="예매 상세를 불러오는 중"/>;

  return <div className="mx-auto grid w-full max-w-2xl gap-6 md:gap-8">
    {notice && <p role="alert" className="border-t border-rule pt-3 text-sm text-char-2">{notice}{order && " 아래는 마지막으로 확인한 주문 정보입니다."}</p>}
    {reportNotice && order?.transferPhase !== "REPORTED" && <p role="alert">{reportNotice}</p>}
    {notice && !denied && <button className="justify-self-start underline" onClick={() => setRefresh(value => value + 1)}>주문 상태 다시 확인</button>}
    {order?.status === "PAID" ? <CustomerLoading label="예매 상세를 불러오는 중"/> : order && <TransferDetails order={order} busy={busy} stale={Boolean(notice)} report={() => void report()} refresh={() => setRefresh(value => value + 1)} />}
    {receiptShown && aggregate && <OrderSourceSurvey aggregate onSave={answer=>sendCount([0,"none","none","none","none",answer.code])} onDismiss={() => {receiptOpen.current=false;setRefresh(value=>value+1);}} />}
    {receiptShown && !aggregate && <OrderSourceSurvey enabled={surveyEnabled} requireConsent={surveyEnabled} onDismiss={() => { receiptOpen.current = false; setRefresh(value => value + 1); }} onSave={async answer => { await apiPost(`/manual-transfer/orders/${encodeURIComponent(orderId)}/source-survey`, { ...answer, version: SURVEY_VERSION, analytics: true, overseas: true, ageEligible: true }); }} onWithdraw={async () => { await apiPost(`/manual-transfer/orders/${encodeURIComponent(orderId)}/source-survey`, { withdraw: true }); }} />}
    {!order && !notice && <CustomerLoading label="주문 정보를 확인하는 중"/>}
    <Link className={outlineButton} href="/orders">내 예매 확인</Link>
  </div>;
}

export function TransferDetails({ order, busy, stale, report, refresh, survey }: { order: TransferOrder; busy: boolean; stale: boolean; report: () => void; refresh: () => void; survey?: React.ReactNode }) {
  const remaining = useServerCountdown(order.depositDueAt ?? order.holdExpiresAt, order.serverNow);
  const reporting = useServerCountdown(order.holdExpiresAt, order.serverNow);
  const pending = order.status === "PENDING";
  const reported = pending && order.transferPhase === "REPORTED";
  const previousReported = useRef(reported);
  const statusHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Only a new, authoritative reported state moves the viewport. Polling and
    // opening an already-reported order must not repeatedly interrupt reading.
    const becameReported = reported && !previousReported.current;
    previousReported.current = reported;
    if (!becameReported) return;
    statusHeading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [reported]);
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

  const title = reported ? "입금 확인 중"
    : deposit ? "계좌이체 안내"
    : canReport ? "입금 종료 · 신고 가능"
    : expired ? "예매 기한 만료"
    : order.status === "CANCELED" ? "예매 취소"
    : order.status === "REFUNDED" ? "환불 완료"
    : pending && reporting === null ? "입금 기한 확인 중"
    : "운영팀 확인 필요";

  return <>
    <section className="grid gap-3 border-t-2 border-char pt-6">
      <h2 ref={statusHeading} tabIndex={-1} className="text-2xl font-bold tracking-[-0.02em] text-char focus:outline-none">{title}</h2>
      {stale && pending && !reported && <p role="alert" className="border-t border-rule pt-3 text-sm">최신 주문 상태를 확인하지 못했습니다. 송금하거나 신고하기 전에 주문 상태를 다시 확인해 주세요.</p>}
      {deposit && <p className="text-sm leading-relaxed text-char-2">{liveAccount ? "아래 계좌로 정확한 금액을 입금해 주세요." : productionBuild ? "입금 계좌를 확인할 수 없습니다. 송금하지 말고 고객 문의를 이용해 주세요." : "테스트 환경에서는 실제 송금 없이 입금완료 신고를 진행합니다."} 신고만으로 예매가 확정되지는 않습니다.</p>}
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
      <div className="grid gap-2 border-t border-rule pt-3 text-sm leading-relaxed">
        <p className="text-char-2">화면을 닫아도 입금 확인은 계속 진행됩니다. 예매가 확정되면 같은 카카오 계정으로 내 예매에서 티켓을 확인할 수 있습니다.</p>
      </div>
      <div className="flex items-center gap-0.5">
        <span className="text-xs text-char-3">마지막 확인 {timeFmt.format(new Date(order.serverNow))}</span>
        <button type="button" aria-label="예매 상태 새로고침" title="예매 상태 새로고침" className="inline-flex size-11 shrink-0 items-center justify-center rounded text-char-3 transition-colors hover:bg-wash hover:text-char focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-char" onClick={refresh}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-4"><path d="M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5M4 13a8 8 0 0 0 14 5l3-3m0 5v-5h-5"/></svg>
        </button>
      </div>
      <Link className="justify-self-start text-sm text-char underline underline-offset-4" href={support}>입금 확인 관련 문의 안내</Link>
    </section>}
    {reported && survey}
    <section aria-label="주문 내역" className="grid gap-3 border-y border-rule py-4">
      <h3 className="text-sm font-bold text-char">주문 내역</h3>
      <p className="font-medium text-char">{order.showTitle}</p>
      <p className="text-sm text-char-2">{fullFmt.format(new Date(order.startsAt))}</p>
      <p className="break-words text-sm text-char-2">{order.items.length}석 · {order.items.map(item => item.seatLabel).join(", ")}</p>
      <OrderSeatMap items={order.items.map(item => ({ label: item.seatLabel, seatKey: item.seatKey }))} className="mx-auto" />
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-rule pt-3">
        <p className="text-xs text-char-3">예매 번호 {order.orderNumber}</p>
        <p className="text-xl font-bold tabular-nums text-char">{formatWon(order.totalAmount)}</p>
      </div>
    </section>
    {deposit && <section aria-label="계좌 정보" className="grid gap-4 rounded border border-rule p-5">
      <div className="grid justify-items-center gap-1 border-b border-rule pb-4 text-center">
        <p className="text-sm text-char-2">입금 가능 시간</p>
        <strong role="timer" className={`text-3xl font-bold tabular-nums ${(remaining ?? 0) <= 60_000 ? "text-red-700" : "text-char"}`}>{formatMmSs(remaining!)}</strong>
        <p className="text-xs text-char-3">{timeFmt.format(new Date(order.depositDueAt ?? order.holdExpiresAt))}까지</p>
        {(remaining ?? 0) <= 60_000 && <p className="text-sm font-medium text-red-700">시간이 부족하다면 새로 송금하지 마세요.</p>}
      </div>
      <div className="flex items-center justify-between gap-2 border-b border-rule pb-4">
        <div><p className="text-sm text-char-2">입금하실 금액</p><p className="text-2xl font-bold tabular-nums">{formatWon(order.totalAmount)}</p></div>
        <button type="button" className={outlineButton} aria-label="입금 금액 복사" disabled={stale} onClick={() => void copy(String(order.totalAmount), "입금 금액")}>복사</button>
      </div>
      <div className="grid gap-1 border-b border-rule pb-4">
        <p className="text-sm text-char-2">입금 계좌</p>
        <p className="font-semibold">{liveAccount ? bankName : productionBuild ? "계좌 확인 필요" : "테스트 은행"}</p>
        <div className="flex items-center justify-between gap-2"><p className="select-all break-all text-xl font-bold tabular-nums">{receivingAccount || "고객 문의"}</p><button type="button" className={outlineButton} aria-label="계좌번호 복사" disabled={stale || !receivingAccount} onClick={() => void copy(receivingAccount.replace(/-/g, ""), "계좌번호")}>복사</button></div>
        <p className="text-sm text-char-2">{liveAccount ? `예금주 ${accountHolder}` : productionBuild ? "" : "예금주 나지르 테스트"}</p>
      </div>
      {payer && <div className="flex items-center justify-between gap-2 text-sm"><span className="text-char-2">입금자명</span><strong>{payer}</strong></div>}
      {!liveAccount && <p className="text-sm font-semibold text-char">{productionBuild ? "계좌 확인 전 실제 송금 금지" : "가상 계좌 · 실제 송금 금지"}</p>}
      <p role="status" className="min-h-5 text-xs text-char-2">{feedback}</p>
    </section>}
    {!deposit && canReport && <section className="grid gap-2 rounded border border-rule p-5">
      <p className="text-sm text-char-2">남은 신고 가능 시간</p>
      <strong role="timer" className="text-3xl font-bold tabular-nums">{formatMmSs(reporting!)}</strong>
      <p className="text-sm">신고 마감 {timeFmt.format(new Date(order.holdExpiresAt))}</p>
      <p className="border-t border-rule pt-3 text-sm font-medium">새로 송금하지 마세요. 이미 기한 내에 입금하셨다면 지금 신고해 주세요.</p>
    </section>}
    {canReport && <div className="grid gap-2">
      {liveAccount ? <div className="grid gap-1 text-sm leading-relaxed text-char-2"><p className="font-semibold text-char">입금 후 입금완료 신고를 해주세요.</p><p>신고 후 운영팀이 입금 내역을 확인합니다.</p></div> : <p className="text-sm text-char-2">{productionBuild ? "이미 입금하셨다면 신고 후 고객 문의를 이용해 주세요." : "이 테스트에서는 가상 입금으로 신고합니다. 관리자 확인 후 예매가 확정됩니다."}</p>}
      <button className={button} disabled={busy || stale} onClick={report}>{busy ? "처리 중…" : order.viewer.purpose === "BOOKING" ? "입금완료 신고" : "카카오 로그인하고 신고 계속하기"}</button>
    </div>}
    {expired && <div className="grid gap-2">
      <p>입금 및 신고 기한이 종료되었습니다. 이미 송금했다면 예매 번호와 함께 문의해 주세요.</p>
      <Link className="underline" href={support}>고객 문의 안내</Link>
      <Link className="underline" href="/booking">다시 예매하기</Link>
    </div>}
    {order.status === "CANCELED" && <p className="text-sm text-char-2">취소된 주문입니다. 이 주문으로 송금하지 마세요. 이미 송금하셨다면 예매 번호와 함께 문의해 주세요.</p>}
    {order.status === "REFUNDED" && <p className="text-sm text-char-2">환불 처리된 주문입니다. 입장에 사용할 수 없습니다.</p>}
    {(title === "운영팀 확인 필요" || order.status === "CANCELED" || order.status === "REFUNDED") && <Link className="underline" href={support}>고객 문의 안내</Link>}
  </>;
}

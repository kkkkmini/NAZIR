import Image from "next/image";
import { connection } from "next/server";
import { manualTransferDevEnabled } from "@/server/booking/manual-transfer-customer";
import { Suspense } from "react";
import { BOOKING_NOTICE, BookingCta } from "@/components/landing/booking-cta";
import { BookingEntry } from "@/components/landing/booking-entry";
import { FixedBookingBar } from "@/components/landing/fixed-booking-bar";
import { SectionTabs } from "@/components/landing/section-tabs";
import { ChevronRightIcon } from "@/components/site/icons";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";
import { LandingSchedule } from "@/components/landing/landing-schedule";
import { nazir } from "@/content/nazir";
import { castPortraits, directorLetter } from "@/content/nazir-assets";
import { luminaArtHall } from "@/content/venue";

/**
 * A1 〈나지르〉 공연 소개·예매 랜딩 (docs/design/01_IA.md §3.1, §4.1) — A안 화이트 미니멀.
 * - 본인인증을 시작하지 않는다(2026-12-04: 회차 → 희망 좌석 → 본인인증 → 좌석 확보).
 * - 공연 사실은 Track B 정본(src/content). 회차·판매 상태·가격은 서버(공개 카탈로그) 값만 표시한다(R-E).
 * - 확정되지 않은 콘텐츠는 항목마다 반복하지 않고 묶어서 "추후 공개"로 안내한다.
 * - 포스터는 제작 예정. 없으면 빈 자리(작품 표기만)를 보여주고 가짜 이미지를 쓰지 않는다.
 */

const facts = [
  { label: "공연장", value: nazir.venue },
  { label: "제작", value: nazir.producer },
  { label: "공연 기간", value: nazir.period },
  { label: "관람 시간", value: nazir.runningTime },
  { label: "관람 연령", value: nazir.ageRating },
];
const knownFacts = facts.filter((f) => f.value);
const pendingFacts = facts.filter((f) => !f.value);

/** 예매 진행 순서 — 확정 정책(D-002, D-004, D-006)과 User Flow 1.1을 따른다. */
const bookingSteps = [
  { title: "회차 선택", body: "관람할 날짜와 시간을 고릅니다." },
  { title: "좌석 선택", body: "배치도에서 원하는 좌석을 고릅니다. 한 번에 최대 10석까지 예매할 수 있습니다." },
  { title: "본인인증", body: "좌석을 확보하기 전에 휴대전화 본인인증을 합니다. 비회원으로 예매할 수 있습니다." },
  { title: "좌석 확보·결제", body: "인증을 마치면 고른 좌석이 바로 확보되고 7분 동안 유지됩니다. 시간 안에 결제해 주세요." },
  { title: "예매 확인서", body: "결제가 완료되면 모바일 예매 확인서를 볼 수 있습니다. 실물 티켓은 공연 당일 현장에서 받습니다." },
];

const bookingNotes = [
  "선택한 좌석의 유지 시간 7분은 연장되지 않습니다.",
  "같은 회차에는 결제 전 주문을 하나만 진행할 수 있습니다. 결제를 마친 뒤에는 같은 회차를 다시 예매할 수 있습니다.",
  "예매 후 좌석은 변경할 수 없습니다. 다른 좌석을 원하시면 결제 전 주문을 취소한 뒤 다시 예매해 주세요.",
  "사용 가능한 결제수단은 결제 단계에서 안내합니다.",
  "결제 결과를 확인하는 동안에는 좌석이 보호되며, 다시 결제하지 않아도 됩니다.",
  "결제 완료 후 취소·환불은 취소·환불 규정에 따릅니다.",
];

/** 예매 영역에 붙는 요약 — 확정 정책만 */
const bookingSummary = [
  "좌석 확보 전 휴대전화 본인인증",
  "한 번에 최대 10석, 같은 회차 결제 전 주문 1건",
  "좌석 확보 후 7분 안에 결제",
  "예매 후 좌석 변경 불가",
];

const TABS = [
  { id: "schedule", label: "일정·가격" },
  { id: "about", label: "공연 소개" },
  { id: "credits", label: "출연진·창작진" },
  { id: "visit", label: "관람 안내" },
  { id: "guide", label: "예매 안내" },
];

const showName = `${nazir.genre} ${nazir.title}`;

/** 본문 섹션 공통 틀 — 세 섹션이 같은 제목·여백·구분선을 쓴다. */
function Section({ id, title, children, last = false }: { id: string; title: string; children: React.ReactNode; last?: boolean }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={"scroll-mt-28 py-9 md:scroll-mt-32 md:py-12 " + (last ? "" : "border-b border-rule")}>
      <h2 id={`${id}-title`} className="text-lg font-bold text-char md:text-xl">
        {title}
      </h2>
      <div className="mt-4 md:mt-5">{children}</div>
    </section>
  );
}

function ShowCredits() {
  return (
    <div className="grid gap-9">
      <div>
        <h3 className="mb-4 text-base font-semibold text-char">출연진 <span className="ml-1 text-xs tracking-wider text-char-3">CAST</span></h3>
        <ul className="grid grid-cols-2 gap-x-5 sm:grid-cols-3">
          {nazir.cast?.map(({ id, role, name }) => {
            const portrait = castPortraits[id];
            return (
              <li key={id} className="min-w-0 border-t border-rule py-3 sm:py-4">
                {portrait && (
                  <div className="relative mb-3 aspect-[3/4] overflow-hidden rounded bg-wash">
                    <Image src={portrait} alt="" fill sizes="(min-width: 80rem) 17rem, (min-width: 40rem) 29vw, 44vw" className="object-cover" />
                  </div>
                )}
                <p className="text-xs text-char-3">{role}</p>
                <p className="mt-0.5 text-base font-semibold text-char">{name}</p>
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <h3 className="mb-4 text-base font-semibold text-char">제작진</h3>
        <dl className="grid gap-x-6 sm:grid-cols-2">
          {nazir.creatives?.map(({ role, name }) => (
            <div key={`${role}-${name}`} className="flex items-baseline justify-between gap-3 border-t border-rule py-3 text-sm">
              <dt className="text-char-3">{role}</dt>
              <dd className="shrink-0 font-medium text-char">{name}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <div className="theme-a flex flex-1 flex-col">
      <SiteHeader tone="light" />

      <main className="mx-auto grid w-full max-w-[77.5rem] flex-1 grid-cols-1 gap-x-16 px-5 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_19rem] lg:pb-24">
        {/* 1. 포스터 + 작품명 + 관람 정보 */}
        <section aria-labelledby="show-title" className="pt-6 md:pt-12 lg:col-start-1 lg:row-start-1 lg:pt-14">
          <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-end gap-x-5 gap-y-6 sm:grid-cols-[13rem_minmax(0,1fr)] sm:grid-rows-[auto_1fr] sm:items-start sm:gap-x-9 sm:gap-y-7 md:grid-cols-[17.5rem_minmax(0,1fr)] md:gap-x-12 xl:grid-cols-[19rem_minmax(0,1fr)]">
            <div className="relative aspect-[1365/2048] overflow-hidden rounded-[0.25rem] bg-char sm:row-span-2">
              {nazir.posterUrl ? (
                <Image
                  src={nazir.posterUrl}
                  alt={`${showName} 포스터`}
                  fill
                  priority
                  className="object-contain"
                  sizes="(min-width: 80rem) 19rem, (min-width: 48rem) 17.5rem, (min-width: 40rem) 13rem, 7.5rem"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2.5 px-3 text-center sm:gap-4">
                  <span className="text-[0.8125rem] font-extrabold tracking-[0.42em] text-white/90 sm:text-xl md:text-2xl">NAZIR</span>
                  <span aria-hidden className="h-px w-6 bg-white/30 sm:w-10" />
                  <span className="text-[0.6875rem] text-white/55 sm:text-xs">포스터 준비 중</span>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5 pb-1 sm:gap-3 sm:pb-0 sm:pt-1">
              <p className="text-[0.8125rem] font-medium text-char-3 sm:text-sm">{nazir.genre}</p>
              <h1 id="show-title" className="text-[1.75rem] font-bold leading-[1.15] tracking-[-0.035em] text-char sm:text-[2.5rem] md:text-[3rem] xl:text-[3.25rem]">
                {nazir.title}
              </h1>
              <p className="text-[0.6875rem] font-semibold tracking-[0.36em] text-char-3 sm:text-xs">{nazir.titleLatin}</p>
            </div>

            <div className="col-span-2 flex flex-col gap-6 sm:col-span-1 sm:col-start-2 md:gap-7">
              <p className="text-[0.9375rem] leading-relaxed text-char-2 md:text-base">
                {nazir.tagline}
              </p>

              {/* 관람 정보 표. 미확정 항목은 칸만 두고 안내는 한 번만 표시한다. */}
              <dl className="border-t border-char text-[0.9375rem]">
                {knownFacts.map((f) => (
                  <div key={f.label} className="grid grid-cols-[5.5rem_1fr] gap-4 border-b border-rule py-3 md:grid-cols-[6.5rem_1fr] md:py-3.5">
                    <dt className="text-char-3">{f.label}</dt>
                    <dd className="text-char">{f.value}</dd>
                  </div>
                ))}
                {pendingFacts.length > 0 && (
                  <div className="grid grid-cols-[5.5rem_1fr] gap-4 border-b border-rule py-3 md:grid-cols-[6.5rem_1fr] md:py-3.5">
                    <dt className="flex flex-col gap-2 text-char-3 md:gap-2.5">
                      {pendingFacts.map((f) => (
                        <span key={f.label}>{f.label}</span>
                      ))}
                    </dt>
                    <dd className="flex flex-col justify-center gap-1 border-l border-rule pl-4">
                      <span className="font-medium text-char">추후 공개</span>
                      <span className="text-[0.8125rem] leading-relaxed text-char-3">확정되는 대로 이 페이지에서 안내합니다.</span>
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </div>
        </section>

        {/* 2. 예매 영역 — 데스크톱은 오른쪽에서 따라 내려오고, 모바일은 관람 정보 바로 아래 */}
        <aside aria-label="예매" className="mt-7 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-14">
          <div className="flex flex-col gap-8 lg:sticky lg:top-22">
            <section id="hero-booking-bar" aria-labelledby="booking-title" className="flex flex-col gap-4 lg:border-t-2 lg:border-char lg:pt-5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="booking-title" className="text-base font-bold text-char md:text-lg">
                  예매
                </h2>
                <span className="text-[0.8125rem] text-char-3">비회원 예매</span>
              </div>
              <p className="text-sm leading-relaxed text-char-2">날짜와 회차는 다음 단계에서 선택합니다.</p>
              <div className="flex flex-col [&>*]:w-full">
                <Suspense fallback={<BookingCta />}>
                  <BookingEntry />
                </Suspense>
              </div>
              <Suspense fallback={null}><RuntimeBookingNotice /></Suspense>
            </section>

            <section aria-labelledby="summary-title" className="hidden flex-col gap-3 border-t border-rule pt-5 lg:flex">
              <h2 id="summary-title" className="text-sm font-bold text-char">
                예매 전 확인
              </h2>
              <Suspense fallback={null}><RuntimeBookingSummary /></Suspense>
              <a href="#guide" className="mt-1 flex items-center gap-0.5 self-start text-[0.8125rem] text-char-3 hover:text-char">
                상세 예매 안내
                <ChevronRightIcon className="h-3.5 w-3.5" />
              </a>
            </section>
          </div>
        </aside>

        {/* 3. 본문 탭 + 섹션 */}
        <div className="mt-10 flex min-w-0 flex-col md:mt-14 lg:col-start-1 lg:row-start-2 lg:mt-16">
          <SectionTabs tabs={TABS} />

          <Section id="schedule" title="공연 일정·가격">
            <Suspense fallback={<div className="h-40 animate-pulse bg-wash motion-reduce:animate-none" />}>
              <LandingSchedule />
            </Suspense>
          </Section>

          <Section id="about" title="공연 소개">
            <div className="max-w-[42rem]">
              <h3 className="text-base font-semibold text-char">시놉시스</h3>
              {nazir.synopsis?.map((paragraph) => (
                <p key={paragraph} className="mt-3 break-keep text-base leading-[1.85] text-char-2">{paragraph}</p>
              ))}
            </div>
            <div className="mt-8">
              <h3 className="text-base font-semibold text-char">연출의 인사말</h3>
              <ul className="mt-4 grid gap-4 sm:grid-cols-2">
                {directorLetter.map(({ src, alt }) => (
                  <li key={src}>
                    <a href={src} aria-label={`${alt} 크게 보기`} className="block rounded border border-rule bg-wash focus-visible:outline-2 focus-visible:outline-offset-4">
                      <Image src={src} alt={alt} width={1268} height={1691} sizes="(min-width: 80rem) 27rem, (min-width: 64rem) 32vw, (min-width: 40rem) 46vw, 92vw" className="h-auto w-full rounded" />
                    </a>
                  </li>
                ))}
              </ul>
              <a href="https://www.nazir.cloud/about/greeting" className="mt-3 inline-block text-sm text-char-2 underline underline-offset-4">공식 홈페이지에서 연출의 인사말 보기</a>
            </div>
          </Section>

          <Section id="credits" title="출연진·창작진">
            <ShowCredits />
          </Section>

          <Section id="visit" title="관람 안내">
            <ul className="flex max-w-[42rem] flex-col gap-2 text-[0.9375rem] leading-relaxed text-char-2">
              {nazir.visitorNotes.map((n) => (
                <li key={n} className="flex gap-2">
                  <span aria-hidden className="text-char-3">
                    ·
                  </span>
                  <span>{n}</span>
                </li>
              ))}
            </ul>
            {luminaArtHall.address && (
              <dl className="mt-5 grid grid-cols-[5.5rem_1fr] gap-3 border-t border-rule pt-4 text-[0.9375rem] md:grid-cols-[6.5rem_1fr]">
                <dt className="text-char-3">오시는 길</dt>
                <dd className="text-char">
                  {luminaArtHall.name} · {luminaArtHall.address}
                </dd>
              </dl>
            )}
          </Section>

          <Section id="guide" title="예매 안내" last>
            <Suspense fallback={null}><RuntimeBookingGuide /></Suspense>
          </Section>
        </div>
      </main>

      <SiteFooter tone="light" />
      {/* 모바일 하단 고정 바가 푸터 내용을 가리지 않도록 여백 */}
      <div className="h-[calc(4.25rem+env(safe-area-inset-bottom,0px))] bg-wash lg:hidden" aria-hidden />
      <FixedBookingBar
        targetId="hero-booking-bar"
        title={showName}
        cta={
          <Suspense fallback={<BookingCta size="sm" label="예매 준비 중" />}>
            <BookingEntry size="sm" />
          </Suspense>
        }
      />
    </div>
  );
}

async function RuntimeBookingNotice() {
  await connection();
  return <p className="text-xs leading-relaxed text-char-3">{manualTransferDevEnabled(process.env) ? "좌석을 고른 뒤 카카오 계정으로 로그인합니다." : BOOKING_NOTICE}</p>;
}

async function RuntimeBookingSummary() {
  await connection();
  const summary = manualTransferDevEnabled(process.env) ? [
    "최대 10석 · 같은 회차의 진행 중인 주문 1건",
    "주문 생성 후 10분 이내 입금",
    "입금 신고 접수 후 관리자 확인",
  ] : bookingSummary;
  return (
    <ul className="flex flex-col gap-2 text-sm text-char-2">
      {summary.map((s) => (
        <li key={s} className="flex gap-2">
          <span aria-hidden className="text-char-3">
            ·
          </span>
          {s}
        </li>
      ))}
    </ul>
  );
}

async function RuntimeBookingGuide() {
  await connection();
  const manual = manualTransferDevEnabled(process.env);
  const steps = manual ? [
    ...bookingSteps.slice(0, 2),
    { title: "카카오 로그인", body: "선택한 좌석의 상태를 확인한 뒤 예매자 정보를 입력합니다." },
    { title: "계좌이체 및 신고", body: "주문 생성 후 10분 이내에 입금하고 입금완료를 신고합니다." },
    { title: "예매 확정", body: "관리자가 입금을 확인하면 내 예매에서 확인서와 티켓을 볼 수 있습니다." },
  ] : bookingSteps;
  const notes = manual ? [
    "입금 기한이 지난 다음 10분 동안은 이미 입금한 경우에만 신고할 수 있습니다.",
    "기한 내 신고하면 관리자 확인까지 좌석이 보호됩니다.",
    "같은 카카오 계정으로 내 예매에 접속하면 진행 중인 주문과 입금 안내를 다시 확인할 수 있습니다.",
  ] : bookingNotes;
  return <>
    <ol className="grid border-t border-rule md:grid-cols-5 md:border-t-0">
      {steps.map((s, i) => (
        <li
          key={s.title}
          className="grid grid-cols-[2rem_1fr] gap-x-3 border-b border-rule py-3.5 md:flex md:flex-col md:gap-2 md:border-b-0 md:border-t-2 md:border-t-rule md:py-0 md:pr-5 md:pt-4 first:md:border-t-char"
        >
          <span className="text-[0.8125rem] font-semibold tabular-nums text-char-3">{String(i + 1).padStart(2, "0")}</span>
          <div className="flex flex-col gap-1">
            <p className="text-[0.9375rem] font-semibold text-char">{s.title}</p>
            <p className="text-[0.8125rem] leading-relaxed text-char-2 md:text-sm">{s.body}</p>
          </div>
        </li>
      ))}
    </ol>
    <div className="mt-8 flex flex-col gap-3 md:mt-10">
      <h3 className="text-sm font-semibold text-char">예매 전에 확인해 주세요</h3>
      <ul className="flex flex-col gap-2 text-[0.8125rem] leading-relaxed text-char-2 md:text-sm">
        {notes.map((n) => (
          <li key={n} className="flex gap-2">
            <span aria-hidden className="text-char-3">
              ·
            </span>
            <span>{n}</span>
          </li>
        ))}
      </ul>
    </div>
  </>;
}

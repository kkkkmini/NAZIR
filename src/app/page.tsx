import Image from "next/image";
import { connection } from "next/server";
import { Suspense } from "react";
import { BOOKING_NOTICE, BookingCta } from "@/components/landing/booking-cta";
import { BookingEntry } from "@/components/landing/booking-entry";
import { FixedBookingBar } from "@/components/landing/fixed-booking-bar";
import { LandingPrice, LandingSchedule } from "@/components/landing/landing-schedule";
import { ProductionStories } from "@/components/landing/production-stories";
import { ScheduleLink } from "@/components/landing/schedule-link";
import { SectionTabs } from "@/components/landing/section-tabs";
import { ShowCast, ShowCharacters, ShowCreativeTeam } from "@/components/landing/show-people";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";
import { nazir } from "@/content/nazir";
import { luminaArtHall } from "@/content/venue";
import { manualTransferDevEnabled } from "@/server/booking/manual-transfer-customer";

const facts = [
  { label: "공연 기간", value: nazir.period },
  { label: "공연장", value: nazir.venue },
  { label: "관람 시간", value: nazir.runningTime },
  { label: "관람 연령", value: nazir.ageRating },
].filter(({ value }) => value);

const tabs = [
  { id: "about", label: "작품 이야기" },
  { id: "credits", label: "출연진" },
  { id: "production", label: "제작 이야기" },
  { id: "visit", label: "관람·예매" },
];

const showName = `${nazir.genre} ${nazir.title}`;

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-28 border-b border-rule py-10 sm:py-14 lg:py-16">
      <h2 id={`${id}-title`} className="text-[1.65rem] font-bold tracking-tight text-char sm:text-4xl">{title}</h2>
      <div className="mt-5 sm:mt-7">{children}</div>
    </section>
  );
}

async function HeroPrice() {
  const price = await LandingPrice();
  return price && (
    <div className="border-t border-rule pt-3">
      <dt className="text-xs font-medium text-char-3">티켓 가격</dt>
      <dd className="mt-1 text-sm font-semibold text-char sm:text-base">{price}</dd>
    </div>
  );
}

export default function Home() {
  return (
    <div className="theme-a flex flex-1 flex-col">
      <SiteHeader tone="light" />
      <main className="mx-auto w-full max-w-[74rem] flex-1 px-5 pb-12 sm:px-8 lg:pb-20">
        <section aria-labelledby="show-title" className="grid items-center gap-7 py-7 sm:grid-cols-[minmax(0,.84fr)_minmax(0,1fr)] sm:gap-9 sm:py-12 lg:gap-16 lg:py-14">
          <div className="relative mx-auto aspect-[1365/2048] w-full max-w-[19rem] overflow-hidden rounded-sm bg-char sm:max-w-[26rem]">
            {nazir.posterUrl && (
              <Image src={nazir.posterUrl} alt={`${showName} 포스터`} fill preload className="object-contain"
                sizes="(min-width: 64rem) 26rem, (min-width: 40rem) 40vw, (min-width: 23rem) 19rem, 89vw" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-char-3">{nazir.genre} · {nazir.producer}</p>
            <h1 id="show-title" className="mt-2 text-[2.75rem] leading-none font-bold tracking-tight text-char sm:text-6xl lg:text-7xl">{nazir.title}</h1>
            <p className="mt-2 text-sm font-semibold tracking-[0.3em] text-char-3">{nazir.titleLatin}</p>
            <p className="mt-5 max-w-[30rem] break-keep text-lg leading-relaxed font-medium text-char sm:text-xl lg:mt-6">{nazir.tagline}</p>
            <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-3">
              {facts.map(({ label, value }) => (
                <div key={label} className="border-t border-rule pt-3">
                  <dt className="text-xs font-medium text-char-3">{label}</dt>
                  <dd className="mt-1 break-keep text-sm font-semibold text-char sm:text-base">{value}</dd>
                </div>
              ))}
              <Suspense fallback={null}><HeroPrice /></Suspense>
            </dl>
            <div id="hero-booking-bar" className="mt-6 flex flex-wrap items-center gap-4 sm:mt-7">
              <Suspense fallback={<BookingCta />}><BookingEntry /></Suspense>
              <ScheduleLink />
            </div>
            <div className="mt-3"><Suspense fallback={null}><RuntimeBookingNotice /></Suspense></div>
          </div>
        </section>

        <details id="schedule" className="scroll-mt-28 border-y border-rule py-4 sm:py-5">
          <summary className="cursor-pointer text-base font-bold text-char">공연 회차·가격</summary>
          <div className="mt-5 max-w-3xl">
            <Suspense fallback={<div className="h-32 bg-wash" />}><LandingSchedule /></Suspense>
          </div>
        </details>

        <SectionTabs tabs={tabs} />

        <Section id="about" title="작품 이야기">
          <div className="max-w-[48rem]">
            <h3 className="text-base font-bold text-char">시놉시스</h3>
            {nazir.synopsis?.map((paragraph) => <p key={paragraph} className="mt-2 break-keep text-base leading-[1.85] text-char-2 sm:text-lg">{paragraph}</p>)}
          </div>
          <ShowCharacters />
        </Section>

        <Section id="credits" title="출연진">
          <ShowCast />
        </Section>

        <Section id="production" title="나지르가 만들어지기까지">
          <ProductionStories />
        </Section>

        <Section id="creative" title="만든 사람들">
          <ShowCreativeTeam />
        </Section>

        <Section id="visit" title="관람 안내">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,.7fr)] lg:gap-12">
            <ul className="list-disc space-y-2 pl-5 text-[0.9375rem] leading-relaxed text-char-2">
              {nazir.visitorNotes.map((note) => <li key={note}>{note}</li>)}
            </ul>
            <div className="rounded-sm bg-wash p-5 sm:p-6">
              <p className="font-bold text-char">{luminaArtHall.name}</p>
              {luminaArtHall.address && <p className="mt-2 break-keep text-sm leading-relaxed text-char-2">{luminaArtHall.address}</p>}
              <a href="/refund-policy" className="mt-4 inline-block text-sm font-semibold text-char underline underline-offset-4">취소·환불 규정</a>
            </div>
          </div>
          <div id="guide" className="mt-8 scroll-mt-28">
            <details className="border-y border-rule py-4">
              <summary className="cursor-pointer font-bold text-char">예매 안내</summary>
              <div className="mt-5"><Suspense fallback={null}><RuntimeBookingGuide /></Suspense></div>
            </details>
            <div className="mt-7">
              <Suspense fallback={<BookingCta />}><BookingEntry /></Suspense>
            </div>
          </div>
        </Section>
      </main>
      <SiteFooter tone="light" />
      <div className="h-[calc(4.25rem+env(safe-area-inset-bottom,0px))] bg-wash lg:hidden" aria-hidden />
      <FixedBookingBar targetId="hero-booking-bar" title={showName} cta={
        <Suspense fallback={<BookingCta size="sm" label="예매 준비 중" />}><BookingEntry size="sm" /></Suspense>
      } />
    </div>
  );
}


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

async function RuntimeBookingNotice() {
  await connection();
  return <p className="text-xs leading-relaxed text-char-3">{manualTransferDevEnabled(process.env) ? "좌석을 고른 뒤 카카오 계정으로 로그인합니다." : BOOKING_NOTICE}</p>;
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

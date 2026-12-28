import { DemoNumbers } from "@/components/landing/demo-numbers";
import Image from "next/image";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { BookingCta } from "@/components/landing/booking-cta";
import { BookingEntry, FloatingBookingEntry } from "@/components/landing/booking-entry";
import { FixedBookingBar } from "@/components/landing/fixed-booking-bar";
import { LandingPrice } from "@/components/landing/landing-schedule";
import { VenueLinks } from "@/components/landing/venue-links";
import { ProductionStories, Letter } from "@/components/landing/production-stories";
import { SectionTabs } from "@/components/landing/section-tabs";
import { ShowCast, ShowCreativeTeam } from "@/components/landing/show-people";
import { MarketingConsent } from "@/components/site/marketing-consent";
import { marketingConfigured } from "@/server/marketing/config";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";
import { nazir } from "@/content/nazir";
import { luminaArtHall } from "@/content/venue";
import { manualTransferDevEnabled } from "@/server/booking/manual-transfer-customer";

const shareTitle = "뮤지컬 〈나지르〉 공식 티켓 예매";
const shareDescription = "2027.02.12–14 · 루미나아트홀 | 그러던 어느 날, 내 삶에 찾아온 노래";
const shareImage = "/nazir/brand/share-v1.jpg";

export const metadata: Metadata = {
  title: "뮤지컬 〈나지르〉 공식 예매 | 2027년 2월 대학로 루미나아트홀",
  description: "2027년 2월 12일~14일 서울 대학로 루미나아트홀에서 만나는 기독교 창작 뮤지컬 〈나지르〉. 청년 아론이 버렸던 노래에 담긴 이야기를 만나보세요. 넘버 미리듣기, 출연진 소개, 회차별 좌석 선택과 티켓 예매까지.",
  alternates: { canonical: "/" },
  verification: { other: { "naver-site-verification": "cf2c9d0d5f619b1d6ac54a63db8fe4dc0d680f31" } },
  openGraph: {
    title: shareTitle, description: shareDescription, siteName: "NAZIR",
    url: "/", locale: "ko_KR", type: "website",
    images: [{ url: shareImage, width: 1200, height: 630, alt: "뮤지컬 나지르 공식 공연 포스터" }],
  },
  twitter: { card: "summary_large_image", title: shareTitle, description: shareDescription, images: [shareImage] },
};

const demo = true;
const tabs = [
  { id: "about", label: "작품 소개" },
  { id: "credits", label: "출연진" },
  ...(demo ? [{id:"numbers",label:"넘버"}] : []),
  { id: "production", label: "제작기" },
  { id: "creative", label: "제작진" },
  { id: "visit", label: "관람 안내" },
];

const showName = `${nazir.genre} ${nazir.title}`;

// One public page covers the run. Do not advertise individual offers or availability here.
const performanceSeries = {
  "@context": "https://schema.org",
  "@type": "EventSeries",
  "@id": "https://nazirticket.com/#nazir-2027",
  url: "https://nazirticket.com/",
  name: showName,
  alternateName: nazir.titleLatin,
  description: nazir.tagline,
  startDate: "2027-02-12",
  endDate: "2027-02-14",
  image: new URL(shareImage, "https://nazirticket.com").href,
  organizer: { "@type": "Organization", name: nazir.producer },
  location: {
    "@type": "PerformingArtsTheater",
    name: luminaArtHall.name,
    address: {
      "@type": "PostalAddress",
      streetAddress: luminaArtHall.address,
      addressLocality: luminaArtHall.city,
      addressCountry: "KR",
    },
  },
};

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="nz-program-section">
      <h2 id={`${id}-title`} className="nazir-hero-copy">{title}</h2>
      <div className="mt-5 sm:mt-7">{children}</div>
    </section>
  );
}

export default function Home() {
  return (
    <div className="theme-a nz-landing flex flex-1 flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(performanceSeries).replace(/</g, "\\u003c") }}
      />
      <SiteHeader tone="light" />
      <main className="mx-auto w-full max-w-[74rem] flex-1 px-5 pb-12 sm:px-8 lg:pb-20">
        <section aria-label={showName} className="-mx-5 bg-[#101010] sm:-mx-8">
          <h1 className="sr-only">{showName}</h1>
          <picture className="block">
            <source media="(min-width: 640px)" srcSet="/nazir/brand/home-banner-desktop.jpeg" width={1536} height={768} />
            {/* eslint-disable-next-line @next/next/no-img-element -- Art direction requires distinct original images; no cropping or duplicate downloads. */}
            <img
              src="/nazir/brand/home-banner-mobile.jpeg"
              alt="무대 위에서 노래하는 아론. 그러던 어느 날, 내 삶에 찾아온 노래."
              width={1229}
              height={1536}
              className="block h-auto w-full aspect-[1229/1536] object-contain sm:aspect-[2/1]"
              loading="eager"
              fetchPriority="high"
            />
          </picture>
        </section>
        <section id="hero-booking-bar" className="relative z-10 mx-auto -mt-8 mb-3 sm:-mt-12 w-full max-w-[64rem] rounded-xl border border-rule bg-paper p-4 sm:p-7">
          <div className="grid gap-3 border-b border-rule pb-3">
            <h2 className="text-xl font-bold tracking-tight text-char sm:text-2xl">티켓 예매</h2>
            <div className="text-lg font-bold tabular-nums text-char sm:text-2xl"><Suspense fallback={null}><LandingPrice /></Suspense></div>
          </div>
          <p className="mt-3 text-sm text-char-2"><strong className="text-char">{nazir.period}</strong><span className="mx-2 text-char-3">|</span>{nazir.venue}</p>
          <p className="mt-1 text-xs text-char-3">{nazir.runningTime} · {nazir.ageRating}</p>
          <div className="mt-5 grid [&>button]:min-h-14 [&>button]:w-full"><Suspense fallback={<BookingCta label="회차 불러오는 중" />}><BookingEntry /></Suspense></div>
        </section>

        <MarketingConsent enabled={marketingConfigured()} />
        <SectionTabs tabs={tabs} />

        <Section id="about" title="Synopsis.">
          <div className="nz-program-synopsis">
            <p>신앙도, 재능도 부족할 것 없었던 청년 아론.<br/>평생을 준비해 온 오디션에서 떨어진 그날, 그가 믿어온 모든 것이 흔들리기 시작한다.</p>
            <div className="relative overflow-hidden"><Image className="object-cover" src="/nazir/brand/synopsis-stage-v2.jpeg" fill sizes="(min-width: 1184px) 1184px, 100vw" alt="" /></div>
            <p>점점 자신의 모습을 잃어가던 아론은 어느 날, 오래전 자신이 버렸던 노래가 누군가의 삶을 변화시켰다는 이야기를 듣게 되는데…</p>
          </div>
        </Section>

        <Section id="credits" title="Characters.">
          <ShowCast />
        </Section>

        {demo && <Section id="numbers" title="넘버 미리듣기"><DemoNumbers /></Section>}
        <Letter />

        <Section id="production" title="Behind the Scenes.">
          <ProductionStories />
        </Section>

        <Section id="creative" title="Credits.">
          <ShowCreativeTeam />
        </Section>

        <Section id="visit" title="관람 안내">
          <div className="nz-program-guide">
            <h3 className="text-xl font-bold">{luminaArtHall.name}</h3>
            {luminaArtHall.address && <>
              <p className="mt-2 text-char-2">{luminaArtHall.address}</p>
              <VenueLinks name={luminaArtHall.name} address={luminaArtHall.address}/>
            </>}
            <details>
              <summary>관람 유의사항</summary>
              <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-char-2">
                {nazir.ageRating && <li>{nazir.ageRating}</li>}
                {nazir.visitorNotes.map(note => <li key={note}>{note}</li>)}
              </ul>
            </details>
            <a href="/refund-policy" className="flex justify-between py-5 font-semibold border-y border-rule">취소·환불 규정 <span aria-hidden>↗</span></a>
          </div>
          <div id="guide" className="nz-program-guide">
            <details>
              <summary>예매 전 확인사항</summary>
              <Suspense fallback={null}><RuntimeBookingGuide /></Suspense>
            </details>
            <div className="mt-7">
              <Suspense fallback={<BookingCta label="회차 불러오는 중" />}><BookingEntry /></Suspense>
            </div>
          </div>
        </Section>
      </main>
      <SiteFooter tone="light" />
      <div className="h-[calc(6rem+env(safe-area-inset-bottom,0px))] bg-wash" aria-hidden />
      <FixedBookingBar targetId="hero-booking-bar">
        <Suspense fallback={null}><FloatingBookingEntry /></Suspense>
      </FixedBookingBar>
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

async function RuntimeBookingGuide() {
  await connection();
  const manual = manualTransferDevEnabled(process.env);
  const steps = manual ? [
    ...bookingSteps.slice(0, 2),
    { title: "카카오 로그인", body: "선택한 좌석의 상태를 확인한 뒤 예매자 정보를 입력합니다." },
    { title: "계좌이체 및 신고", body: "주문 생성 후 10분 이내에 입금하고 반드시 ‘입금완료 신고’ 버튼을 눌러 주세요." },
    { title: "예매 확정", body: "관리자가 입금을 확인하면 내 예매에서 확인서와 티켓을 볼 수 있습니다." },
  ] : bookingSteps;
  const notes = manual ? [
    "입금 기한이 지난 다음 10분 동안은 이미 입금한 경우에만 신고할 수 있습니다.",
    "기한 내 신고하면 관리자 확인까지 좌석이 보호됩니다.",
    "같은 카카오 계정으로 내 예매에 접속하면 진행 중인 주문과 입금 안내를 다시 확인할 수 있습니다.",
  ] : bookingNotes;
  return <>
    <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {steps.map((s, i) => (
        <li
          key={s.title}
          className="grid grid-cols-[1.5rem_1fr] gap-x-2 border-t border-rule pt-3"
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
      <h4 className="text-sm font-semibold text-char">{manual ? "입금과 예매 확인" : "결제와 예매 확인"}</h4>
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

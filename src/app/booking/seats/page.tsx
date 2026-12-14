import { CustomerLoading } from "@/components/site/customer-loading";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RuntimeBookingStepHeader } from "@/components/booking/runtime-booking-step-header";
import { SeatPicker } from "@/components/seats/seat-picker";
import { STATE_LABEL } from "@/components/booking/session-labels";
import { SessionRedirect } from "@/components/seats/session-redirect";
import { DevNote } from "@/components/site/dev-note";
import { nazir } from "@/content/nazir";
import { connection } from "next/server";
import { catalogSource } from "@/server/catalog/catalog-source";
import { getSeatMap } from "@/server/seats/get-seat-map";

export const metadata: Metadata = { title: "좌석 선택 | 뮤지컬 〈나지르〉 | NAZIR" };

/**
 * A3-3 좌석 선택 (IA §4.1, User Flow 1.1 4~5단계) — A안 화이트 미니멀.
 * - 좌석 상태·가격·구매 가능 수는 서버 값만 표시한다. 선택은 "확보 전"이다(7분 타이머는 A3-4).
 * - 이 화면에 도착했다는 사실은 본인인증 완료를 뜻하지 않는다. 실제로는 서버가 BOOKING 세션을 검증하고,
 *   없으면 A3-2로 보낸다(세션 조회 API 미구현).
 */
export default function SeatsPage(props: PageProps<"/booking/seats">) {
  return (
    <div className="theme-a flex flex-1 flex-col">
      <RuntimeBookingStepHeader current={2} showTitle={nazir.title} tone="light" />
      <main className="flex-1">
        <div className="mx-auto flex max-w-[77.5rem] flex-col gap-5 px-5 py-6 sm:px-8 md:gap-9 md:py-12">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-[1.375rem] font-bold tracking-[-0.03em] text-char md:text-[1.75rem]">좌석 선택</h1>
            <Suspense fallback={<p className="text-sm text-char-2">&nbsp;</p>}>
              <SeatsSubtitle />
            </Suspense>
          </div>
          <Suspense fallback={<CustomerLoading label="좌석 정보를 불러오는 중"/>}>
            <SeatsLoader searchParams={props.searchParams} />
          </Suspense>
        </div>
      </main>
    </div>
  );
}

/** 부제: 실제 공개 좌석(조회 전용)이면 조회 안내, 개발용 확보 시뮬레이션이면 기존 문구. 출처 규칙은 catalog-source.ts. */
async function SeatsSubtitle() {
  await connection();
  return <p className="text-sm text-char-2">{manualTransferDevEnabled(process.env)?"원하는 좌석을 선택한 뒤 예매를 진행해 주세요. 주문을 생성하기 전에는 좌석이 확보되지 않습니다.":"원하는 좌석을 고른 뒤 본인인증을 마치면 좌석이 바로 확보됩니다."}</p>;
}

async function SeatsLoader({ searchParams }: { searchParams: PageProps<"/booking/seats">["searchParams"] }) {
  const { session } = await searchParams;
  const sessionId = typeof session === "string" ? session : undefined;
  const map = await getSeatMap(sessionId);

  if (map.kind === "not-ready") {
    return (
      <Panel title="좌석 선택을 준비하고 있습니다" body="본인인증과 좌석 정보가 연결되면 이곳에서 좌석을 선택할 수 있습니다.">
        <Link href="/" className="text-sm font-medium text-char underline underline-offset-4">
          공연 정보로 돌아가기
        </Link>
      </Panel>
    );
  }
  if (map.kind === "invalid-session") {
    if (!sessionId) return <SessionRedirect />;
    return (
      <Panel title="이 회차는 지금 좌석을 선택할 수 없습니다" body="판매 상태가 바뀌었을 수 있습니다. 회차를 다시 선택해 주세요.">
        <Link href="/booking" className="text-sm font-medium text-char underline underline-offset-4">
          회차 다시 선택
        </Link>
      </Panel>
    );
  }

  if (map.kind === "not-sellable") {
    const copy = NOT_SELLABLE[map.status] ?? NOT_SELLABLE.UNAVAILABLE;
    return (
      <Panel title={copy.title} body={copy.body}>
        <p className="text-xs text-char-3" data-session-status={map.status}>
          회차 상태: {STATE_LABEL[map.status]}
        </p>
        <Link href="/booking" className="text-sm font-medium text-char underline underline-offset-4">
          회차 다시 선택
        </Link>
      </Panel>
    );
  }

  if (map.kind === "identity-required") {
    const body =
      map.reason === "lookup-only"
        ? "예매 확인용 본인인증으로는 좌석을 선택할 수 없습니다. 예매용 본인인증을 진행해 주세요."
        : map.reason === "other-browser"
          ? "본인인증을 진행한 브라우저에서만 좌석을 선택할 수 있습니다. 이 브라우저에서 다시 인증해 주세요."
          : "좌석을 확보하려면 휴대전화 본인인증이 필요합니다. 인증 시간이 끝났다면 다시 인증해 주세요.";
    return (
      <Panel title="본인인증이 필요합니다" body={body}>
        <Link href="/booking/verify" className="inline-flex min-h-12 items-center justify-center rounded-[0.25rem] bg-btn px-7 text-[0.9375rem] font-semibold text-white hover:bg-btn-hover" data-action="go-verify">
          본인인증 하기
        </Link>
        <Link href="/booking" className="text-sm font-medium text-char underline underline-offset-4">
          회차 다시 선택
        </Link>
      </Panel>
    );
  }

  if (map.kind === "live") {
    if (!map.layout.ok) {
      // 배치도 버전·좌석 키가 맞지 않으면 좌석 위치를 확신할 수 없으므로 선택을 막는다(fail-closed).
      return (
        <Panel title="좌석 배치도를 확인할 수 없어 좌석을 선택할 수 없습니다" body="좌석 정보를 점검하고 있습니다. 잠시 후 다시 시도해 주세요.">
          <p className="text-xs text-char-3" data-layout-error={map.layout.reason}>
            오류 코드: {map.layout.reason}
          </p>
          <Link href="/booking" className="text-sm font-medium text-char underline underline-offset-4">
            회차 선택으로 돌아가기
          </Link>
        </Panel>
      );
    }
    return (
      <div className="flex flex-col gap-6 md:gap-9">
        {map.testData && <DevNote>{manualTransferDevEnabled(process.env)?"테스트 환경입니다. 가상 입금으로 예매를 검수하며 실제 송금하지 마세요.":"테스트 환경입니다. 테스트 DB의 좌석으로 실제 주문 절차를 진행하며, 결제는 테스트 결제만 가능합니다."}</DevNote>}
        <SeatPicker
          key={map.sessionId}
          sessionId={map.sessionId}
          sessionStartsAt={map.sessionStartsAt}
          showTitle={`뮤지컬 ${nazir.title}`}
          seats={map.seats}
          quota={map.quota}
          manualTransfer={manualTransferDevEnabled(process.env)}
          identityRequired={map.identity === "verified" ? null : map.identity.required}
          live={{ version: map.layout.version, cells: map.layout.cells }}
          dev={false}
        />
      </div>
    );
  }

  if (map.kind === "live-readonly") {
    return (
      <div className="flex flex-col gap-6 md:gap-9">
        {map.testData && <DevNote>테스트 DB의 좌석 데이터입니다(local/test). 좌석 조회만 가능하며 좌석 확보·예매는 아직 연결되지 않았습니다.</DevNote>}
        <SeatPicker
          key={map.sessionId}
          sessionId={map.sessionId}
          sessionStartsAt={map.sessionStartsAt}
          showTitle={`뮤지컬 ${nazir.title}`}
          seats={map.seats}
          readOnly
          quota={null}
          seatLimit={map.seatLimit}
          dev={false}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 md:gap-9">
      <DevNote>개발용 좌석 배치·가격·상태입니다. 이 화면에 도착했다고 본인인증이 완료된 것은 아니며, 좌석 확보도 시뮬레이션입니다.</DevNote>
      <SeatPicker
        key={map.sessionId}
        sessionId={map.sessionId}
        sessionStartsAt={map.sessionStartsAt}
        showTitle={`뮤지컬 ${nazir.title}`}
        seats={map.seats}
        quota={map.quota}
        dev
      />
    </div>
  );
}

function Panel({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <section className="flex flex-col items-start gap-2.5 border-y border-rule py-12 md:py-16">
      <h2 className="text-xl font-bold text-char">{title}</h2>
      <p className="text-[0.9375rem] text-char-2">{body}</p>
      {children}
    </section>
  );
}

/** Q-032/033: 서버가 구분한 회차 상태별 안내. 운영 상태가 좌석 수보다 우선한다. 사석(BLOCKED)만 남은 경우를 매진으로 부르지 않는다(서버 판단). */
const NOT_SELLABLE: Record<string, { title: string; body: string }> = {
  UPCOMING: { title: "아직 예매가 시작되지 않았습니다", body: "예매 오픈 일정에 맞춰 다시 방문해 주세요." },
  TEMPORARILY_UNAVAILABLE: { title: "지금은 선택할 수 있는 좌석이 없습니다", body: "다른 고객이 결제 중인 좌석이 있습니다. 결제가 끝나지 않으면 좌석이 다시 열리니 잠시 후 다시 확인해 주세요." },
  SOLD_OUT: { title: "이 회차는 매진되었습니다", body: "다른 회차를 선택해 주세요." },
  PREPARING: { title: "이 회차의 좌석 정보를 준비하고 있습니다", body: "좌석이 등록되면 예매할 수 있습니다." },
  PAUSED: { title: "이 회차의 판매가 일시 중지되었습니다", body: "잠시 후 다시 확인해 주세요." },
  CLOSED: { title: "이 회차의 예매가 종료되었습니다", body: "온라인 예매 가능 시간이 지났거나 판매가 끝났습니다." },
  CANCELED: { title: "이 회차 공연이 취소되었습니다", body: "예매하신 분께는 별도로 안내합니다." },
  UNAVAILABLE: { title: "이 회차는 지금 좌석을 선택할 수 없습니다", body: "판매 상태가 바뀌었을 수 있습니다. 회차를 다시 선택해 주세요." },
};

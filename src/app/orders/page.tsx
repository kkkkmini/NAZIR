import { stagingAutoLoginAllowed } from "@/server/config/staging-auto-login";
import { StagingCustomerLogin } from "@/components/identity/staging-login";
import { CustomerLoading } from "@/components/site/customer-loading";
import { customerRefundEnabled } from "@/server/booking/customer-refund-app-deps";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import type { Metadata } from "next";
import { Suspense } from "react";
import { LookupStart } from "@/components/identity/lookup-start";
import { OrderList } from "@/components/orders/order-list";
import { parseOrderFilter } from "@/components/orders/customer-order-model";
import { DevNote } from "@/components/site/dev-note";
import { SiteFooter } from "@/components/site/site-footer";
import { OrderPageHeader } from "@/components/orders/order-page-header";
import { devPreviewEnabled } from "@/server/dev/dev-preview";
import { getIdentityStartMode } from "@/server/identity/identity-start-mode";
import { getOrderList } from "@/server/orders/get-order-list";

export const metadata: Metadata = { title: "예매 확인 | 뮤지컬 〈나지르〉 | NAZIR" };

/**
 * A4 예매 확인 입구 (IA §4.1, User Flow 1.4) — A안 화이트 미니멀.
 * 유효한 조회·예매 인증 세션이 있으면 A4-2 목록을, 없으면 A4-1 조회 본인인증을 보여 주는 자리다.
 * 목록은 Step 7 GET /orders와 같은 서비스로 읽는다(get-order-list.ts). [DEV] 목록 미리보기는 local/test fixture 전용.
 * 인증 성공이나 세션 존재를 화면에서 가정하지 않는다.
 */
export default function OrdersPage(props: PageProps<"/orders">) {
  return (
    <div className="theme-a flex flex-1 flex-col">
      <OrderPageHeader title="내 예매" backHref="/" refresh/>
      <main className="flex-1">
        <div className="mx-auto flex max-w-[45rem] flex-col gap-5 px-5 py-6 sm:px-8 md:gap-9 md:py-12">
          <Suspense fallback={<CustomerLoading label="내 예매를 불러오는 중"/>}>
            <OrdersEntry searchParams={props.searchParams} />
          </Suspense>
        </div>
      </main>
      <SiteFooter tone="light" />
    </div>
  );
}

async function OrdersEntry({ searchParams }: { searchParams: PageProps<"/orders">["searchParams"] }) {
  // DB 출처: 실제 GET /orders(Step 7). 유효한 예매·조회 인증 세션이 있으면 A4-2, 없으면 A4-1(서버가 판단).
  // local/test [DEV] fixture에서는 preview=list|empty일 때만 고정 샘플.
  const params = await searchParams;
  const preview = typeof params.preview === "string" ? params.preview : null;
  const manual = manualTransferDevEnabled(process.env);
  const filter = parseOrderFilter(params.filter);
  const pageNo = typeof params.page === "string" && /^[1-9][0-9]{0,3}$/.test(params.page) ? Number(params.page) : 1;
  const [list, mode] = await Promise.all([getOrderList(preview, pageNo), getIdentityStartMode()]);
  if (list.kind === "live") {
    return (
      <div className="flex flex-col gap-6 md:gap-9">
        {devPreviewEnabled() && <DevNote>테스트 환경의 실제 주문 목록입니다(테스트 DB). 실제 예매가 아닙니다.</DevNote>}
        <OrderList view={list} dev={false} manual={manual} filter={filter} refundEnabled={customerRefundEnabled(process.env)} />
      </div>
    );
  }
  if (list.kind === "dev-sample") {
    return (
      <div className="flex flex-col gap-6 md:gap-9">
        <DevNote>내 예매 목록 미리보기입니다. 고정 샘플이며 실제 주문이 아닙니다.</DevNote>
        <OrderList view={list} dev manual={manual} filter={filter} />
      </div>
    );
  }
  if (list.kind === "identity-required" && mode === "live" && stagingAutoLoginAllowed(process.env)) return <StagingCustomerLogin purpose="LOOKUP" />;
  return (
    <div className="flex flex-col gap-6 md:gap-9">
      {mode === "dev-preview" && <DevNote>개발용 미리보기입니다. 실제 본인인증을 하지 않으며 조회 인증 세션도 발급되지 않습니다.</DevNote>}
      {mode === "live" && !manualTransferDevEnabled(process.env) && devPreviewEnabled() && <DevNote>개발·테스트용 Mock 본인인증으로 진행합니다. 실제 휴대전화 본인확인이 아닙니다.</DevNote>}
      <LookupStart mode={mode} manualTransfer={manual} />
    </div>
  );
}

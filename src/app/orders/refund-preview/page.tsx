import { CustomerLoadingPage } from "@/components/site/customer-loading";
import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { manualTransferDevEnabled } from "@/server/booking/manual-transfer-customer";
import { RefundPreview } from "@/components/orders/refund-preview";
import { SiteHeader } from "@/components/site/site-header";

export const metadata: Metadata = { title: "환불 UX 검수 · NAZIR", robots: { index: false, follow: false } };

export default function Page() {
  return <Suspense fallback={<CustomerLoadingPage label="검수 화면을 불러오는 중"/>}><PreviewLoader/></Suspense>;
}
async function PreviewLoader() {
  await connection();
  if (process.env.VERCEL_ENV === "production" || !manualTransferDevEnabled(process.env)) notFound();
  return <div className="theme-a flex flex-1 flex-col"><SiteHeader tone="light"/><main className="mx-auto w-full max-w-[45rem] px-5 py-6 sm:px-8 md:py-12"><RefundPreview/></main></div>;
}

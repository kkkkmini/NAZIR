import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { BookingStepHeader } from "@/components/booking/booking-step-header";
import { SurveyPreview } from "@/components/order/survey-preview";
import { nazir } from "@/content/nazir";
export const metadata = { robots: { index: false, follow: false }, title: "설문 Preview | NAZIR" };
export default function Page() {
  return <Suspense fallback={null}><PreviewOnly/></Suspense>;
}
async function PreviewOnly() {
  await connection();
  if (process.env.VERCEL_ENV !== "preview" || !["feature/marketing-survey-preview","feature/marketing-survey-production"].includes(process.env.VERCEL_GIT_COMMIT_REF ?? "")) notFound();
  return <div className="theme-a flex flex-1 flex-col">
    <BookingStepHeader current={4} showTitle={nazir.title} manualTransfer tone="light"/>
    <main className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8 md:py-12"><SurveyPreview now={new Date().toISOString()}/></main>
  </div>;
}

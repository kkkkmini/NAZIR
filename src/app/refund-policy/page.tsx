import type { Metadata } from "next";
import { RefundPolicy } from "@/components/site/refund-policy";

export const metadata: Metadata = { title: "취소·환불 규정 · NAZIR" };

export default function Page() {
  return <RefundPolicy />;
}

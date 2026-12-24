import Link from "next/link";
import { ReviewPolicyPage } from "./review-policy-page";
import { refundSections } from "./launch-policy-text";

export function RefundPolicy({ refundHref = "/orders", refundLabel = "예매 취소 · 환불" }: { refundHref?: string; refundLabel?: string }) {
  return <ReviewPolicyPage title="취소·환불 규정" sections={refundSections} notice="현재 적용: 공연 시작 전 미사용 티켓 전액 환불 · 취소 수수료 0%"
    footer={<Link prefetch={false} href={refundHref} className="underline underline-offset-4 hover:text-char">{refundLabel}</Link>}/>;
}

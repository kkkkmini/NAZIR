import type { Metadata } from "next";
import Link from "next/link";
import { CUSTOMER_SUPPORT } from "@/components/site/business-info";
import { ReviewPolicyPage } from "@/components/site/review-policy-page";

export const metadata: Metadata = { title: "고객 문의 안내 | NAZIR" };

export default function Page() {
  return <ReviewPolicyPage title="고객 문의 안내" sections={[
    {title:"예매 및 입금 확인",paragraphs:["내 예매에서 예매 상태를 확인할 수 있습니다. 입금 확인 중이면 중복 입금하지 마세요."]},
    {title:"취소·환불",paragraphs:["내 예매에서 티켓을 선택하여 환불을 신청할 수 있습니다. 문의가 필요한 경우 예매번호와 문제 내용을 준비해 주세요. 비밀번호, 인증번호 및 전체 계좌번호는 일반 채팅에 보내지 마세요."]},
    {title:"공식 문의 채널",paragraphs:[`전화: ${CUSTOMER_SUPPORT.phone}`, `이메일: ${CUSTOMER_SUPPORT.email}`, "운영시간: 평일 10:00~18:00. 개인정보 관련 문의 담당자: 정은수."]},
  ]} footer={<Link href="/orders" className="underline underline-offset-4">내 예매 확인</Link>}/>;
}

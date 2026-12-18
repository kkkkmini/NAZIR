import type { Metadata } from "next";
import { ReviewPolicyPage } from "@/components/site/review-policy-page";
import { termsSections } from "@/components/site/launch-policy-text";

export const metadata: Metadata = { title: "이용약관 · NAZIR" };

export default function Page() {
  return <ReviewPolicyPage title="이용약관" sections={termsSections}/>;
}

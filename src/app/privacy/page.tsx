import type { Metadata } from "next";
import { ReviewPolicyPage } from "@/components/site/review-policy-page";
import { privacySections } from "@/components/site/launch-policy-text";

export const metadata: Metadata = { title: "개인정보처리방침 · NAZIR" };

export default function Page() {
  return <ReviewPolicyPage title="개인정보처리방침" sections={privacySections}/>;
}

import { PageTitle, SiteShell } from "./site-shell";
import { STANDARD_REFUND_TARIFF } from "@/shared/refund-tariff";
import { LAUNCH_POLICY_EFFECTIVE_DATE } from "@/shared/launch-policy";

export type PolicySection = { title: string; paragraphs: readonly string[]; refundTable?: boolean; afterTable?: readonly string[] };

export function ReviewPolicyPage({ title, sections, footer, notice }: {
  title: string;
  sections: readonly PolicySection[];
  footer?: React.ReactNode;
  notice?: React.ReactNode;
}) {
  return <SiteShell>
    <article className="grid gap-7">
      <PageTitle title={title}/>
      <p className="border-l-2 border-char bg-wash px-4 py-3 text-sm leading-relaxed text-char-2" role="note">
        {notice ?? <>내부 검토용 · 실제 거래에 적용되는 최종 고지가 아닙니다.<br/>
        시행 예정일: {LAUNCH_POLICY_EFFECTIVE_DATE}</>}
      </p>
      {sections.map(section => <section key={section.title} className="grid gap-3 border-t border-rule pt-5">
        <h2 className="font-bold text-char">{section.title}</h2>
        {section.paragraphs.map((paragraph, i) => <p key={i} className="whitespace-pre-line text-sm leading-[1.8] text-char-2 md:text-[0.9375rem]">{paragraph}</p>)}
        {section.refundTable && <div className="overflow-hidden rounded border border-rule">
          <table className="w-full table-fixed border-collapse text-sm">
            <caption className="border-b border-rule bg-wash px-3 py-3 text-left font-semibold">차등 취소 수수료 기준 (시행 전)</caption>
            <thead className="bg-wash text-xs text-char-2"><tr><th scope="col" className="w-1/2 px-3 py-3 text-left font-medium">취소 시점</th><th scope="col" className="px-1 py-3 text-center font-medium">수수료</th><th scope="col" className="px-1 py-3 text-center font-medium">환불률</th></tr></thead>
            <tbody>{STANDARD_REFUND_TARIFF.map(tier=><tr key={tier.minDays} className="border-t border-rule"><th scope="row" className="break-keep px-3 py-3 text-left font-medium">{tier.label}</th><td className="px-1 py-3 text-center tabular-nums">{tier.feeRate}%</td><td className="px-1 py-3 text-center font-semibold tabular-nums">{100-tier.feeRate}%</td></tr>)}</tbody>
          </table>
        </div>}
        {section.afterTable?.map((paragraph,i)=><p key={i} className="text-sm leading-[1.8] text-char-2 md:text-[0.9375rem]">{paragraph}</p>)}
      </section>)}
      {footer && <div className="border-t border-rule pt-5 text-sm text-char-2">{footer}</div>}
    </article>
  </SiteShell>;
}

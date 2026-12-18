import { PageTitle, SiteShell } from "./site-shell";
import { LAUNCH_POLICY_EFFECTIVE_DATE } from "@/shared/launch-policy";

export type PolicySection = { title: string; paragraphs: readonly string[] };

export function ReviewPolicyPage({ title, sections, footer }: {
  title: string;
  sections: readonly PolicySection[];
  footer?: React.ReactNode;
}) {
  return <SiteShell>
    <article className="grid gap-7">
      <PageTitle title={title}/>
      <p className="border-l-2 border-char bg-wash px-4 py-3 text-sm leading-relaxed text-char-2" role="note">
        내부 검토용 · 실제 거래에 적용되는 최종 고지가 아닙니다.<br/>
        시행 예정일: {LAUNCH_POLICY_EFFECTIVE_DATE}
      </p>
      {sections.map(section => <section key={section.title} className="grid gap-3 border-t border-rule pt-5">
        <h2 className="font-bold text-char">{section.title}</h2>
        {section.paragraphs.map((paragraph, i) => <p key={i} className="whitespace-pre-line text-sm leading-[1.8] text-char-2 md:text-[0.9375rem]">{paragraph}</p>)}
      </section>)}
      {footer && <div className="border-t border-rule pt-5 text-sm text-char-2">{footer}</div>}
    </article>
  </SiteShell>;
}

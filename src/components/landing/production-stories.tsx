import { directorLetter, praysoundSlides } from "@/content/nazir-assets";
import { praysoundIntro, productionTimeline } from "@/content/nazir-programme";
import { ProgrammeGallery } from "./programme-gallery";

export function ProductionStories() {
  return (
    <div className="space-y-10 sm:space-y-14">
      <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1fr)] lg:gap-16">
        <div className="space-y-4 lg:pt-12">
          <h3 className="text-xl font-bold tracking-tight text-char sm:text-2xl">Praysound에 대하여</h3>
          {praysoundIntro.map((paragraph) => <p key={paragraph} className="max-w-lg break-keep leading-relaxed text-char-2">{paragraph}</p>)}
        </div>
        <ProgrammeGallery title="Praysound 이야기" slides={praysoundSlides} />
      </section>

      <div className="grid items-start gap-9 border-t border-rule pt-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,.8fr)] lg:gap-16">
        <section className="min-w-0">
          <h3 className="mb-4 text-xl font-bold tracking-tight text-char sm:text-2xl">연출의 편지</h3>
          <ProgrammeGallery title="연출의 편지" slides={directorLetter} />
        </section>
        <section>
          <h3 className="mb-5 text-xl font-bold tracking-tight text-char sm:text-2xl">제작 과정</h3>
          <ol className="border-l border-rule pl-5">
            {productionTimeline.map(({ date, title }) => (
              <li key={title} className="relative pb-4 last:pb-0 before:absolute before:top-1.5 before:-left-[1.5rem] before:size-1.5 before:rounded-full before:bg-[#795c36]">
                <p className="text-xs tabular-nums text-char-3">{date}</p>
                <p className="mt-0.5 text-sm font-semibold text-char">{title}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

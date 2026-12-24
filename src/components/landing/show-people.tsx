import { nazir } from "@/content/nazir";
import { castPortraitPlaceholder, castPortraits } from "@/content/nazir-assets";
import { characterDescriptions, productionCreditGroups } from "@/content/nazir-programme";
import { CastGallery } from "./cast-gallery";

const cast = nazir.cast ?? [];

export function ShowCast() {
  const profiles = cast.map((member) => ({
    ...member,
    portrait: castPortraits[member.id] ?? castPortraitPlaceholder,
    temporary: !castPortraits[member.id],
    description: characterDescriptions[member.id],
  }));
  return <CastGallery profiles={profiles} />;
}

export function ShowCreativeTeam() {
  return (
    <div className="space-y-7">
      <div>
        <p className="text-sm text-char-2">총괄 · 각본</p>
        <p className="nazir-hero-copy mt-1 text-2xl font-bold">정은수</p>
      </div>
      <div className="grid gap-x-10 gap-y-7 md:grid-cols-2">
        {productionCreditGroups.map(({ title, entries }) => (
          <section key={title} className="border-t border-rule pt-4">
            <h3 className="mb-2 font-bold text-char">{title}</h3>
            <dl className="divide-y divide-rule text-sm">
              {entries.map(({ role, name }) => (
                <div key={role} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2.5">
                  <dt className="break-keep text-char-2">{role}</dt>
                  <dd className="break-keep text-right font-semibold text-char">{name}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}

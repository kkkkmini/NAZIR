import { nazir } from "@/content/nazir";
import { castPortraits } from "@/content/nazir-assets";
import { characterDescriptions, productionCreditGroups } from "@/content/nazir-programme";
import { CastGallery } from "./cast-gallery";

const cast = nazir.cast ?? [];

export function ShowCast() {
  const profiles = cast.slice(0, 6).map(member => ({
    ...member,
    portrait: castPortraits[member.id],
    description: characterDescriptions[member.id],
  }));
  const supporting = cast.slice(6).filter(member => !member.id.startsWith("ensemble-"));
  const ensemble = cast.filter(member => member.id.startsWith("ensemble-"));

  return (
    <>
      <CastGallery profiles={profiles} />
      <section className="nz-cast-supporting" aria-labelledby="supporting-cast">
        <h3 id="supporting-cast" className="nazir-hero-copy">그 외 등장인물</h3>
        <ul>
          {supporting.map(member => (
            <li key={member.id}>
              <h4>{member.role} <span>{member.name}</span></h4>
              <p>{characterDescriptions[member.id]}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="nz-program-ensemble">
        <h3 className="nazir-hero-copy">앙상블</h3>
        <ul>{ensemble.map(member => <li key={member.id}>{member.name}</li>)}</ul>
      </section>
    </>
  );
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

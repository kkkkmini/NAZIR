import { nazir } from "@/content/nazir";
import { castPortraitPlaceholder, castPortraits } from "@/content/nazir-assets";
import { characterDescriptions, productionCreditGroups } from "@/content/nazir-programme";
import { CastGallery } from "./cast-gallery";

const cast = nazir.cast ?? [];

export function ShowCast() {
  const profiles = cast.slice(0, 6).map(member => ({
    ...member,
    portrait: castPortraits[member.id] ?? castPortraitPlaceholder,
    temporary: !castPortraits[member.id],
    description: characterDescriptions[member.id],
  }));
  const supporting = cast.slice(6).filter(member => !member.id.startsWith("ensemble-"));
  const ensemble = cast.filter(member => member.id.startsWith("ensemble-"));

  return (
    <>
      <CastGallery profiles={profiles} />
      <details className="nz-cast-more">
        <summary>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M1 1h5v5H1zM10 1h5v5h-5zM1 10h5v5H1zM10 10h5v5h-5z" />
          </svg>
          그 외 배역 · 앙상블
        </summary>
        <section className="nz-cast-supporting">
          <ul>
            {supporting.map(member => (
              <li key={member.id}>
                <h3>{member.role} <span>{member.name}</span></h3>
                <p>{characterDescriptions[member.id]}</p>
              </li>
            ))}
          </ul>
        </section>
        <section className="nz-program-ensemble">
          <h3 className="nazir-hero-copy">앙상블</h3>
          <ul>{ensemble.map(member => <li key={member.id}>{member.name}</li>)}</ul>
        </section>
      </details>
    </>
  );
}

function CreditRows({ entries }: { entries: (typeof productionCreditGroups)[number]["entries"] }) {
  return (
    <dl className="divide-y divide-rule text-sm">
      {entries.map(({ role, name }) => (
        <div key={role} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2.5">
          <dt className="break-keep text-char-2">{role}</dt>
          <dd className="break-keep text-right font-semibold text-char">{name}</dd>
        </div>
      ))}
    </dl>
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
        {productionCreditGroups.map(({ title, entries, teams }) => {
          const isDirection = title === "연출팀";
          return (
            <section key={title} className={`border-t border-rule pt-4 ${isDirection ? "md:col-span-2" : ""}`}>
              <h3 className="mb-2 font-bold text-char">{title}</h3>
              <div className={isDirection ? "md:w-[calc(50%-1.25rem)]" : undefined}>
                <CreditRows entries={entries} />
              </div>
              {teams && (
                <div className={`mt-4 grid gap-x-10 gap-y-5 border-l border-rule pl-4 md:pl-5 ${isDirection ? "md:grid-cols-2" : ""}`}>
                  {teams.map(team => (
                    <section key={team.title}>
                      <h4 className="mb-2 text-sm font-bold text-char">{team.title}</h4>
                      <CreditRows entries={team.entries} />
                    </section>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

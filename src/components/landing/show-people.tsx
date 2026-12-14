import { nazir, type CreditEntry } from "@/content/nazir";
import { castPortraitPlaceholder, castPortraits } from "@/content/nazir-assets";
import { characterDescriptions, productionStaff } from "@/content/nazir-programme";
import { CastGallery } from "./cast-gallery";

const cast = nazir.cast ?? [];
const leadCredits = (nazir.creatives ?? []).slice(0, 4);
const teamCredits = (nazir.creatives ?? []).slice(4);

export function ShowCast() {
  const profiles = cast.map((member) => ({
    ...member,
    portrait: castPortraits[member.id] ?? castPortraitPlaceholder,
    temporary: !castPortraits[member.id],
    description: characterDescriptions[member.id],
  }));
  return <CastGallery profiles={profiles} />;
}

function Credits({ entries }: { entries: CreditEntry[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
      {entries.map(({ role, name }) => (
        <li key={`${role}-${name}`}>
          <p className="break-keep text-xs font-medium text-char-3 sm:text-sm">{role}</p>
          <p className="mt-1 text-lg font-bold text-char">{name}</p>
        </li>
      ))}
    </ul>
  );
}

export function ShowCreativeTeam() {
  return (
    <div className="space-y-7">
      <Credits entries={leadCredits} />
      <section className="border-t border-rule pt-5">
        <h3 className="mb-4 font-bold text-char">팀장진</h3>
        <Credits entries={teamCredits} />
      </section>
      <section className="border-t border-rule pt-5">
        <h3 className="mb-3 font-bold text-char">스태프</h3>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm leading-relaxed text-char-2">
          {productionStaff.map((name) => <li key={name}>{name}</li>)}
        </ul>
      </section>
    </div>
  );
}

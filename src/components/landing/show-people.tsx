import Image from "next/image";
import { nazir, type CreditEntry } from "@/content/nazir";
import { castPortraits } from "@/content/nazir-assets";
import { characterDescriptions, productionStaff } from "@/content/nazir-programme";

const cast = nazir.cast ?? [];
const leadCredits = (nazir.creatives ?? []).slice(0, 4);
const teamCredits = (nazir.creatives ?? []).slice(4);

export function ShowCharacters() {
  const supporting = cast.filter(({ id }) => id !== "aaron" && characterDescriptions[id]);

  return (
    <section aria-labelledby="characters-title" className="mt-12 sm:mt-16">
      <h3 id="characters-title" className="text-xl font-bold tracking-tight text-char sm:text-2xl">작품 속 인물</h3>
      <div className="mt-5 grid items-center gap-3 border-y border-rule bg-wash px-5 py-6 sm:grid-cols-[minmax(8rem,.45fr)_1fr] sm:gap-8 sm:px-8 sm:py-9">
        <h4 className="text-3xl font-bold tracking-tight text-char sm:text-4xl">아론</h4>
        <p className="max-w-[37rem] break-keep leading-relaxed text-char-2 sm:text-lg">{characterDescriptions.aaron}</p>
      </div>
      <ul className="mt-5 grid gap-x-12 sm:grid-cols-2">
        {supporting.map(({ id, role }) => (
          <li key={id} className="grid grid-cols-[4rem_1fr] items-baseline gap-3 border-b border-rule py-4 sm:gap-4">
            <h4 className="text-base font-bold text-char">{role}</h4>
            <p className="break-keep text-[0.9375rem] leading-relaxed text-char-2">{characterDescriptions[id]}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ShowCast() {
  const principal = cast.filter(({ role }) => !role.startsWith("앙상블"));
  const ensemble = cast.filter(({ role }) => role.startsWith("앙상블"));
  return (
    <>
      <ul className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-9 lg:gap-y-10">
        {principal.map(({ id, role, name }) => {
          const portrait = castPortraits[id];
          return (
            <li key={id}>
              {portrait && (
                <div className="relative mb-4 aspect-[3/4] overflow-hidden bg-wash">
                  <Image src={portrait} alt="" fill sizes="(min-width: 80rem) 17rem, (min-width: 64rem) 23vw, (min-width: 40rem) 30vw, 45vw" className="object-cover" />
                </div>
              )}
              <p className="text-sm font-semibold text-[#795c36]">{role}</p>
              <p className="mt-0.5 text-2xl font-bold tracking-tight text-char sm:text-[1.75rem]">{name}</p>
            </li>
          );
        })}
      </ul>
      <div className="mt-9 border-t border-rule pt-5 sm:mt-12 sm:grid sm:grid-cols-[8rem_1fr] sm:gap-5">
        <h3 className="text-base font-bold text-char">앙상블</h3>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-4 sm:mt-0">
          {ensemble.map(({ id, role, name }) => {
            const portrait = castPortraits[id];
            return (
              <li key={id} className={portrait ? "w-24" : undefined}>
                {portrait && <Image src={portrait} alt="" width={96} height={128} className="mb-2 aspect-[3/4] w-full object-cover" />}
                <span className="sr-only">{role} </span><span className="font-semibold text-char-2">{name}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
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

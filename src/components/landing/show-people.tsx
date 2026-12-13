import Image from "next/image";
import { nazir, type CreditEntry } from "@/content/nazir";
import { castPortraits } from "@/content/nazir-assets";
import { characterDescriptions, productionStaff } from "@/content/nazir-programme";

const cast = nazir.cast ?? [];
const [leadCredits, teamCredits] = [(nazir.creatives ?? []).slice(0, 4), (nazir.creatives ?? []).slice(4)];
const castGrid = "grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4";

export function ShowCharacters() {
  const characters = cast.filter(({ id }) => characterDescriptions[id]);
  return (
    <div className="mt-8">
      <h3 className="mb-4 text-lg font-bold text-char">작품 속 인물</h3>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {characters.map(({ id, role }) => (
          <li key={id} className="rounded-sm bg-wash p-5 sm:p-6">
            <h4 className="text-base font-bold text-char">{role}</h4>
            <p className="mt-2 break-keep text-sm leading-relaxed text-char-2">{characterDescriptions[id]}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CastCards({ entries }: { entries: typeof cast }) {
  return (
    <ul className={castGrid}>
      {entries.map(({ id, role, name }) => {
        const portrait = castPortraits[id];
        return (
          <li key={id} className="overflow-hidden rounded-sm border border-rule bg-paper">
            {portrait && (
              <div className="relative aspect-[3/4] bg-wash">
                <Image src={portrait} alt="" fill sizes="(min-width: 80rem) 17rem, (min-width: 64rem) 23vw, 45vw" className="object-cover" />
              </div>
            )}
            <div className="px-4 py-4 sm:p-5">
              <p className="break-keep text-xs font-semibold tracking-wide text-char-3">{role}</p>
              <p className="mt-1.5 text-lg font-bold tracking-tight text-char sm:text-xl">{name}</p>
              {characterDescriptions[id] && (
                <details className="mt-3 text-sm leading-relaxed text-char-2">
                  <summary className="cursor-pointer font-medium">배역 소개</summary>
                  <p className="mt-2 break-keep">{characterDescriptions[id]}</p>
                </details>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ShowCast() {
  return (
    <div className="space-y-7">
      <CastCards entries={cast.filter(({ role }) => !role.startsWith("앙상블"))} />
      <div>
        <h3 className="mb-3 text-base font-bold text-char">앙상블</h3>
        <CastCards entries={cast.filter(({ role }) => role.startsWith("앙상블"))} />
      </div>
    </div>
  );
}

function CreditCards({ credits }: { credits: CreditEntry[] }) {
  return (
    <ul className={castGrid}>
      {credits.map(({ role, name }) => (
        <li key={`${role}-${name}`} className="rounded-sm bg-wash px-4 py-4 sm:p-5">
          <p className="break-keep text-xs font-medium text-char-3 sm:text-sm">{role}</p>
          <p className="mt-1.5 text-lg font-bold text-char sm:text-xl">{name}</p>
        </li>
      ))}
    </ul>
  );
}

export function ShowCreativeTeam() {
  return (
    <>
      <CreditCards credits={leadCredits} />
      <details className="mt-5 border-y border-rule py-4">
        <summary className="cursor-pointer font-semibold text-char">전체 제작진 보기</summary>
        <div className="mt-5 space-y-5">
          <div>
            <h3 className="mb-3 text-base font-bold text-char">팀장진</h3>
            <CreditCards credits={teamCredits} />
          </div>
          <div>
            <h3 className="mb-3 text-base font-bold text-char">스태프</h3>
            <ul className="flex flex-wrap gap-2">
              {productionStaff.map((name) => <li key={name} className="rounded-full bg-wash px-4 py-2 text-sm text-char">{name}</li>)}
            </ul>
          </div>
        </div>
      </details>
    </>
  );
}

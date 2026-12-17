"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";

interface CastProfile {
  id: string;
  role: string;
  name: string;
  portrait: string;
  temporary: boolean;
  description?: string;
}

const principalSizes = "(min-width: 80rem) 17rem, (min-width: 64rem) 23vw, (min-width: 40rem) 30vw, 45vw";
const ensembleSizes = "(min-width: 80rem) 10rem, (min-width: 64rem) 13vw, (min-width: 40rem) 18vw, 29vw";

function CastTile({ profile, ensemble = false, onOpen }: {
  profile: CastProfile;
  ensemble?: boolean;
  onOpen: (profile: CastProfile) => void;
}) {
  const { role, name, portrait } = profile;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${role} · ${name}, 배역 소개`}
      onClick={() => onOpen(profile)}
      className="group block w-full rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-char"
    >
      <div className="relative aspect-square overflow-hidden rounded-sm bg-[#1d1816]">
        <Image src={portrait} alt="" fill sizes={ensemble ? ensembleSizes : principalSizes}
          className="object-cover object-[center_38%] transition-transform duration-300 group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100" />
        <span aria-hidden="true" className="absolute right-2 bottom-2 grid size-7 place-items-center rounded-full bg-black/70 text-base leading-none font-medium text-white sm:size-8">+</span>
      </div>
      <span className="mt-2.5 block text-xs font-semibold text-char-2 sm:text-sm">{role}</span>
      <span className={ensemble ? "block font-semibold text-char" : "block text-xl font-bold tracking-tight text-char sm:text-[1.625rem]"}>{name}</span>
    </button>
  );
}

export function CastGallery({ profiles }: { profiles: CastProfile[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [selected, setSelected] = useState<CastProfile | null>(null);
  const principal = profiles.filter(({ role }) => !role.startsWith("앙상블"));
  const ensemble = profiles.filter(({ role }) => role.startsWith("앙상블"));

  useEffect(() => {
    const panel = dialog.current;
    if (selected && panel && !panel.open) {
      panel.showModal();
      panel.querySelector<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });
    }
  }, [selected]);

  return (
    <>
      <p className="mb-5 text-sm leading-relaxed text-char-2">
        사진을 누르면 배역 소개를 볼 수 있습니다.
        {profiles.some(({ temporary }) => temporary) && (
          <span className="ml-2 inline-block text-char-3">무대 조명 이미지는 촬영본을 기다리는 자리입니다.</span>
        )}
      </p>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4 lg:gap-y-9">
        {principal.map((profile) => <li key={profile.id}><CastTile profile={profile} onOpen={setSelected} /></li>)}
      </ul>
      <div className="mt-9 border-t border-rule pt-6 sm:mt-12">
        <h3 className="text-lg font-bold text-char">앙상블</h3>
        <ul className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-7 lg:gap-4">
          {ensemble.map((profile) => <li key={profile.id}><CastTile profile={profile} ensemble onOpen={setSelected} /></li>)}
        </ul>
      </div>

      <dialog ref={dialog} aria-labelledby={selected ? titleId : undefined} onClose={() => setSelected(null)}
        className="m-auto max-h-[calc(100dvh_-_1.5rem)] w-[calc(100%_-_1.5rem)] max-w-[38rem] overflow-auto overscroll-contain rounded-lg bg-paper p-0 text-char shadow-xl backdrop:bg-black/65">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-rule bg-paper px-4 py-2 sm:px-6">
          <p tabIndex={-1} className="text-sm font-semibold text-char-2 outline-none">배역 소개</p>
          <form method="dialog">
            <button className="min-h-11 min-w-11 rounded-full px-2 text-sm font-semibold hover:bg-wash focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-char">닫기</button>
          </form>
        </div>
        {selected && (
          <div className="grid items-start gap-5 px-4 pt-4 pb-6 sm:grid-cols-[minmax(0,.75fr)_minmax(0,1fr)] sm:items-center sm:gap-7 sm:p-6">
            <div className="relative aspect-[4/3] overflow-hidden rounded-sm bg-[#1d1816] sm:aspect-[4/5]">
              <Image src={selected.portrait} alt="" fill sizes="(min-width: 40rem) 15rem, 90vw" className="object-cover object-[center_38%]" />
              {selected.temporary && <span className="absolute right-2 bottom-2 rounded-sm bg-black/75 px-2 py-1 text-xs text-white">임시 이미지</span>}
            </div>
            <div className="min-w-0">
              <h3 id={titleId} className="text-3xl font-bold tracking-tight">{selected.role}</h3>
              <p className="mt-1 text-base font-semibold text-char-2">{selected.name}</p>
              <p className="mt-4 break-keep text-base leading-relaxed text-char-2">
                {selected.description ?? "배역 소개를 준비 중입니다."}
              </p>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

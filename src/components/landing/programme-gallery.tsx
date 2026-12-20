"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import type { ProgrammeSlide } from "@/content/nazir-assets";

const controlClass = "min-h-11 min-w-11 rounded-full border border-rule px-3 text-sm font-semibold disabled:opacity-35";

export function ProgrammeGallery({ title, slides }: { title: string; slides: ProgrammeSlide[] }) {
  const rail = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(0);

  function goTo(next: number) {
    const track = rail.current;
    const card = track?.children[next] as HTMLElement | undefined;
    if (!track || !card) return;
    track.scrollTo({ left: card.offsetLeft });
    setIndex(next);
  }

  function syncIndex() {
    const track = rail.current;
    const cardWidth = (track?.children[1] as HTMLElement | undefined)?.offsetLeft;
    if (track && cardWidth) setIndex(Math.min(slides.length - 1, Math.round(track.scrollLeft / cardWidth)));
  }

  return (
    <div className="mx-auto w-full max-w-[32rem]">
      <div className="mb-3 flex items-center justify-between gap-3 text-char">
        <button type="button" className={controlClass} disabled={index === 0} onClick={() => goTo(index - 1)}>
          <span aria-hidden>← </span>이전
        </button>
        <p aria-live="polite" className="text-sm tabular-nums text-char-2">{index + 1} / {slides.length}</p>
        <button type="button" className={controlClass} disabled={index === slides.length - 1} onClick={() => goTo(index + 1)}>
          다음<span aria-hidden> →</span>
        </button>
      </div>
      <ul
        ref={rail}
        aria-label={title}
        onScroll={syncIndex}
        className="relative flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {slides.map((card) => (
          <li key={card.src} className="w-[90%] shrink-0 snap-start last:mr-[10%] sm:w-full sm:last:mr-0">
            <Image src={card.src} alt={card.alt} width={card.width} height={card.height}
                sizes="(min-width: 64rem) 32rem, (min-width: 40rem) 66vw, 82vw" className="h-auto w-full rounded-sm bg-wash" />
          </li>
        ))}
      </ul>
    </div>
  );
}

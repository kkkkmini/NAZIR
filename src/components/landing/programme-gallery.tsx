"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import type { ProgrammeSlide } from "@/content/nazir-assets";

const controlClass = "min-h-11 min-w-11 rounded-full border border-rule px-3 text-sm font-semibold disabled:opacity-35";

export function ProgrammeGallery({ title, slides }: { title: string; slides: ProgrammeSlide[] }) {
  const rail = useRef<HTMLUListElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [expandedIndex, setExpandedIndex] = useState(0);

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

  function expandedGoTo(next: number) {
    setExpandedIndex(next);
    goTo(next);
  }

  const slide = slides[expandedIndex];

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
        {slides.map((card, position) => (
          <li key={card.src} className="w-[90%] shrink-0 snap-start last:mr-[10%] sm:w-full sm:last:mr-0">
            <button
              type="button"
              aria-label={`${card.alt} 크게 보기`}
              onClick={() => {
                goTo(position);
                setExpandedIndex(position);
                dialog.current?.showModal();
              }}
              className="relative block w-full overflow-hidden rounded-sm bg-wash focus-visible:outline-2 focus-visible:-outline-offset-4"
            >
              <Image src={card.src} alt={card.alt} width={card.width} height={card.height}
                sizes="(min-width: 64rem) 32rem, (min-width: 40rem) 66vw, 82vw" className="h-auto w-full" />
              <span aria-hidden className="absolute right-2 bottom-2 rounded-full bg-char px-3 py-1.5 text-xs font-semibold text-white">크게 보기</span>
            </button>
          </li>
        ))}
      </ul>
      <dialog
        ref={dialog}
        aria-label={`${title} 크게 보기`}
        onKeyDown={(event) => {
          const next = expandedIndex + (event.key === "ArrowRight" ? 1 : -1);
          if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && slides[next]) {
            event.preventDefault();
            expandedGoTo(next);
          }
        }}
        className="m-auto max-h-[95dvh] w-[min(96vw,48rem)] max-w-none overflow-auto rounded bg-paper p-4 text-char backdrop:bg-black/75"
      >
        <div className="sticky -top-4 z-10 -mx-1 mb-3 flex items-center justify-between gap-4 bg-paper px-1 py-1">
          <p aria-live="polite" className="text-sm font-semibold">{title} · {expandedIndex + 1} / {slides.length}</p>
          <form method="dialog"><button className={controlClass}>닫기</button></form>
        </div>
        <Image src={slide.src} alt={slide.alt} width={slide.width} height={slide.height}
          sizes="(min-width: 50rem) 46rem, 90vw" className="h-auto w-full" />
        <div className="mt-3 flex justify-between">
          <button type="button" className={controlClass} disabled={expandedIndex === 0} onClick={() => expandedGoTo(expandedIndex - 1)}>이전</button>
          <button type="button" className={controlClass} disabled={expandedIndex === slides.length - 1} onClick={() => expandedGoTo(expandedIndex + 1)}>다음</button>
        </div>
      </dialog>
    </div>
  );
}

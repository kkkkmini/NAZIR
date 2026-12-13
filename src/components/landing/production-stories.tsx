"use client";

import { useState } from "react";
import { directorLetter, praysoundSlides } from "@/content/nazir-assets";
import { praysoundIntro, productionTimeline } from "@/content/nazir-programme";
import { ProgrammeGallery } from "./programme-gallery";

const topics = [
  { id: "praysound", title: "Praysound 이야기" },
  { id: "letter", title: "연출의 편지" },
  { id: "timeline", title: "제작 과정" },
] as const;

export function ProductionStories() {
  const [topic, setTopic] = useState<(typeof topics)[number]["id"]>("praysound");

  return (
    <div className="mt-6 sm:mt-8">
      <div role="group" aria-label="제작 이야기 주제" className="flex flex-wrap gap-2">
        {topics.map(({ id, title }) => (
          <button key={id} type="button" aria-controls="production-story" aria-pressed={topic === id} onClick={() => setTopic(id)}
            className="min-h-11 rounded-full border border-rule px-4 text-sm font-semibold text-char aria-pressed:border-char aria-pressed:bg-char aria-pressed:text-white">
            {title}
          </button>
        ))}
      </div>
      <div id="production-story" className="mt-6 rounded-sm border border-rule bg-wash px-4 py-6 sm:px-8 sm:py-10">
        {topic === "praysound" && (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1fr)] lg:gap-12">
            <div className="space-y-4 lg:pt-5">
              <h3 className="text-xl font-bold text-char sm:text-2xl">Praysound에 대하여</h3>
              {praysoundIntro.map((paragraph) => <p key={paragraph} className="break-keep leading-relaxed text-char-2">{paragraph}</p>)}
            </div>
            <ProgrammeGallery title="Praysound 이야기" slides={praysoundSlides} />
          </div>
        )}
        {topic === "letter" && <ProgrammeGallery title="연출의 편지" slides={directorLetter} />}
        {topic === "timeline" && (
          <ol className="mx-auto max-w-2xl border-l border-rule pl-5 sm:pl-8">
            {productionTimeline.map(({ date, title }) => (
              <li key={title} className="relative pb-6 last:pb-0 before:absolute before:top-1.5 before:-left-[1.55rem] before:size-2 before:rounded-full before:bg-char sm:before:-left-[2.3rem]">
                <p className="text-sm tabular-nums text-char-3">{date}</p>
                <p className="mt-1 font-semibold text-char">{title}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";

/**
 * A1 본문 탭(공연 소개 · 출연진·창작진 · 예매 안내). 같은 페이지 안의 섹션으로 이동하는 링크이며,
 * 스크롤 위치에 따라 현재 섹션을 표시한다. 공통 헤더(h-14/md:h-16) 바로 아래에 붙어 따라온다.
 * 모바일은 네 탭을 균등 배치하고 가로 스크롤바를 숨긴다(좁은 화면에서도 넘치면 스와이프만 가능).
 */
export function SectionTabs({ tabs }: { tabs: { id: string; label: string }[] }) {
  const [active, setActive] = useState(tabs[0]?.id);

  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const els = tabs.map((t) => document.getElementById(t.id)).filter((e): e is HTMLElement => Boolean(e));
    const observer = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-128px 0px -55% 0px" },
    );
    els.forEach((e) => observer.observe(e));
    return () => observer.disconnect();
  }, [tabs]);

  return (
    <nav aria-label="공연 정보" className="sticky top-14 z-20 -mx-5 border-b md:top-16 border-char/15 bg-paper/95 px-5 backdrop-blur sm:-mx-8 sm:px-8 lg:mx-0 lg:px-0">
      <ul className="flex overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-1">
        {tabs.map((t) => {
          const on = t.id === active;
          return (
            <li key={t.id} className="min-w-0 flex-1 sm:flex-none">
              <a
                href={`#${t.id}`}
                aria-current={on ? "true" : undefined}
                onClick={() => setActive(t.id)}
                className={
                  "relative block whitespace-nowrap px-1 py-3.5 text-center text-[0.8125rem] tracking-[-0.02em] transition-colors min-[390px]:text-sm sm:px-3.5 sm:text-[0.9375rem] md:px-6 md:py-4 " +
                  (on ? "font-bold text-char" : "text-char-3 hover:text-char")
                }
              >
                {t.label}
                <span aria-hidden className={"absolute inset-x-2 -bottom-px h-0.5 " + (on ? "bg-char" : "bg-transparent")} />
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

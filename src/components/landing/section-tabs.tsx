"use client";

import { useEffect, useRef, useState } from "react";


export function SectionTabs({ tabs }: { tabs: { id: string; label: string }[] }) {
  const [active, setActive] = useState(tabs[0]?.id);

  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = nav.current;
    if (!bar) return;
    let start = window.scrollY;
    let previous = start;
    function update() {
      if (!bar) return;
      const y = Math.max(window.scrollY, 0);
      const hidden = bar.hasAttribute("data-hidden");
      if (bar.getBoundingClientRect().top > 0 || y < 64) {
        bar.removeAttribute("data-hidden");
        start=y;
      } else if (hidden) {
        start=Math.max(start,y);
        if (start-y>20) { bar.removeAttribute("data-hidden"); start=y; }
      } else {
        if (previous>y) start=y;
        if (y-start>36) { bar.setAttribute("data-hidden",""); start=y; }
      }
      previous=y;
    }
    window.addEventListener("scroll",update,{passive:true});
    return ()=>window.removeEventListener("scroll",update);
  },[]);

  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const els = tabs.map((t) => document.getElementById(t.id)).filter((e): e is HTMLElement => Boolean(e));
    const observer = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-66px 0px -55% 0px" },
    );
    els.forEach((e) => observer.observe(e));
    return () => observer.disconnect();
  }, [tabs]);

  return (
    <nav ref={nav} aria-label="공연 정보" className="nz-tabs sticky top-0 z-20 -mx-5 border-b border-char/15 bg-paper/95 px-5 backdrop-blur sm:-mx-8 sm:px-8 lg:mx-0 lg:px-0">
      <ul className="flex overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-1">
        {tabs.map((t) => {
          const on = t.id === active;
          return (
            <li key={t.id} className="min-w-max flex-1 sm:flex-none">
              <a
                href={`#${t.id}`}
                aria-current={on ? "true" : undefined}
                onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  const section = document.getElementById(t.id);
                  if (!section) return;
                  event.preventDefault();
                  setActive(t.id);
                  history.replaceState(history.state, "", "#"+t.id);
                  const top = section.getBoundingClientRect().top;
                  const inset = top<0 ? (nav.current?.offsetHeight ?? 56) : 0;
                  window.scrollBy({top:top-inset,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
                }}
                className={
                  "relative block whitespace-nowrap px-1.5 py-3.5 text-center text-[0.8125rem] tracking-[-0.02em] transition-colors min-[390px]:text-sm sm:px-3.5 sm:text-[0.9375rem] md:px-6 md:py-4 " +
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

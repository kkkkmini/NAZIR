"use client";

import { useEffect, useState } from "react";
import { nazir } from "@/content/nazir";
import { luminaArtHall } from "@/content/venue";

/**
 * 상단 예매 버튼을 지나면 화면 하단에 예매 진입점을 유지한다.
 */
export function FixedBookingBar({ targetId, title, cta }: { targetId: string; title: string; cta: React.ReactNode }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const target = document.getElementById(targetId);
    if (!target || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(!entry.isIntersecting && entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 64));
    }, { rootMargin: "-64px 0px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [targetId]);

  return (
    <div
      aria-hidden={!visible}
      inert={!visible}
      className={
        "fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-paper/95 pb-[env(safe-area-inset-bottom,0px)] shadow-[0_-6px_24px_#0000000d] backdrop-blur transition-transform duration-200 motion-reduce:transition-none " +
        (visible ? "translate-y-0" : "translate-y-full")
      }
    >
      <div className="mx-auto flex max-w-[74rem] items-center gap-4 px-5 py-2.5 sm:px-8">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.9375rem] font-bold text-char">{title}</p>
          <p className="truncate text-xs text-char-3">{luminaArtHall.name} · {nazir.period ?? "공연 일정 추후 공개"}</p>
        </div>
        {cta}
      </div>
    </div>
  );
}

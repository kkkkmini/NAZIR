"use client";

import { useEffect, useState } from "react";
import { nazir } from "@/content/nazir";

/**
 * 상단 예매 버튼을 지나면 화면 하단에 예매 진입점을 유지한다.
 */
export function FixedBookingBar({ targetId, title, price, cta }: { targetId: string; title: string; price?: React.ReactNode; cta: React.ReactNode }) {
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
        "fixed inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-40 mx-auto w-[calc(100%-1.5rem)] max-w-[24rem] rounded-xl bg-[#171717] text-white shadow-lg transition-transform duration-200 motion-reduce:transition-none " +
        (visible ? "translate-y-0" : "translate-y-[150%]")
      }
    >
      <div className="flex items-center gap-3 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-white/75">{nazir.period ?? title}</p>
          <div className="truncate text-base font-bold text-white">{price ?? title}</div>
        </div>
        {cta}
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";

/** Keep the compact booking shortcut out of the way until the hero's schedule and CTA have passed. */
export function FixedBookingBar({ targetId, children }: { targetId: string; children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const target = document.getElementById(targetId);
    if (!target) return;
    // Match the observer root margin so the mobile transition cannot miss its threshold.
    const update = () => setVisible(target.getBoundingClientRect().bottom <= 64);
    update();
    if (typeof window.IntersectionObserver !== "function") {
      window.addEventListener("scroll", update, { passive: true });
      window.addEventListener("resize", update);
      return () => { window.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setVisible(!entry.isIntersecting && entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 64));
    }, { rootMargin: "-64px 0px 0px" });
    observer.observe(target);
    window.addEventListener("resize", update);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); };
  }, [targetId]);

  return (
    <div aria-hidden={!visible} inert={!visible}
      className={"pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] transition-[opacity,transform] duration-200 motion-reduce:transition-none sm:px-6 " +
        (visible ? "translate-y-0 opacity-100" : "translate-y-full opacity-0")}>
      <div className={`w-full max-w-[24rem] ${visible ? "pointer-events-auto" : ""}`}>{children}</div>
    </div>
  );
}

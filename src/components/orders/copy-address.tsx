"use client";

import { useState } from "react";

/** 공연장 주소 복사(지도 앱에 붙여 넣기용). 외부 지도 서비스로 보내지 않는다. */
export function CopyAddress({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="min-h-9 text-[0.8125rem] text-char underline underline-offset-4"
      data-action="copy-address"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          window.setTimeout(() => setDone(false), 2000);
        } catch {}
      }}
    >
      <span aria-live="polite">{done ? "주소를 복사했습니다" : "주소 복사"}</span>
    </button>
  );
}

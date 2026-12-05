"use client";

import { useRef, useState } from "react";

/**
 * Mock 본인인증 선택 폼(local/test 전용). 첫 제출 즉시 모든 버튼을 막고, 이후 제출은 무시한다.
 * - 같은 버튼·다른 버튼 연속 클릭, Enter 반복 모두 첫 제출만 서버로 간다(form 기본 제출, JS 없이도 동작).
 * - 서버도 같은 거래의 두 번째 제출을 안전하게 처리한다(mock-control.ts handleMockComplete). 실제 NICE 복귀도
 *   콜백이 같은 state에 대해 멱등(callback.ts)이고, 시작 버튼은 inFlight로 한 번만 보낸다.
 */
export function MockIdentityForm({ txn, options }: { txn: string; options: { value: string; label: string }[] }) {
  const sent = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <form
      method="post"
      action="/api/v1/mock/identity/complete"
      className="flex flex-col gap-3"
      aria-busy={busy !== null}
      onSubmit={(e) => {
        if (sent.current) {
          e.preventDefault();
          return;
        }
        sent.current = true;
        const sub = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        setBusy(sub?.value ?? "");
      }}
    >
      <input type="hidden" name="txn" value={txn} />
      {options.map((o) => (
        <button
          key={o.value}
          type="submit"
          name="outcome"
          value={o.value}
          aria-disabled={busy !== null}
          className={"rounded border px-4 py-2 text-left " + (busy !== null ? "cursor-wait opacity-60" : "")}
        >
          {o.label}
          {busy === o.value && <span className="ml-2 text-sm text-neutral-500">처리 중…</span>}
        </button>
      ))}
      {busy !== null && (
        <p role="status" className="text-sm text-neutral-600">
          인증 결과를 전달하고 있습니다. 잠시만 기다려 주세요.
        </p>
      )}
    </form>
  );
}

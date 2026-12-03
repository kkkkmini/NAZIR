"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type AsyncState<T> = { status: "loading"; data: T | null; error: null } | { status: "ready"; data: T; error: null } | { status: "error"; data: T | null; error: unknown };

/**
 * 조회 훅. deps가 바뀌면 다시 불러오고, 이전 요청 결과는 버린다(경합 방지).
 * reload()는 변경 작업 후 서버 상태로 성공을 확인하는 데 쓴다.
 */
export function useAsync<T>(load: (signal: AbortSignal) => Promise<T>, deps: readonly unknown[]): AsyncState<T> & { reload: () => void } {
  const [tick, setTick] = useState(0);
  // 조회 키(deps + 재조회 횟수). 결과는 키와 함께 저장하고, 키가 다르면 '불러오는 중'으로 본다(이전 데이터는 유지해 깜박임 방지).
  const key = `${deps.map((d) => String(d)).join("\u0001")}\u0002${tick}`;
  const [result, setResult] = useState<{ key: string | null; status: "ready" | "error"; data: T | null; error: unknown }>({ key: null, status: "ready", data: null, error: null });
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    const ctrl = new AbortController();
    loadRef.current(ctrl.signal).then(
      (data) => {
        if (!ctrl.signal.aborted) setResult({ key, status: "ready", data, error: null });
      },
      (error) => {
        if (!ctrl.signal.aborted) setResult((s) => ({ key, status: "error", data: s.data, error }));
      },
    );
    return () => ctrl.abort();
  }, [key]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const state: AsyncState<T> =
    result.key !== key
      ? { status: "loading", data: result.data, error: null }
      : result.status === "error"
        ? { status: "error", data: result.data, error: result.error }
        : { status: "ready", data: result.data as T, error: null };
  return { ...state, reload };
}

/**
 * 변경 작업 실행기: 진행 중에는 다시 실행되지 않는다(이중 제출 방지 — 버튼 disabled와 별개로 ref로도 막는다).
 */
export function useMutation<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(
    async (...args: A): Promise<{ ok: true; value: R } | { ok: false; error: unknown }> => {
      if (busyRef.current) return { ok: false, error: new Error("BUSY") };
      busyRef.current = true;
      setBusy(true);
      setError(null);
      try {
        const value = await fn(...args);
        return { ok: true, value };
      } catch (e) {
        setError(e);
        return { ok: false, error: e };
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [fn],
  );
  const reset = useCallback(() => setError(null), []);
  return { run, busy, error, reset };
}

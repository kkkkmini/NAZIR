"use client";

import { Select } from "../ui/select";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AdminEnvProvider, type AdminEnv } from "../api/context";
import type { AdminMe } from "../api/client";
import { ConsoleShell } from "../shell/admin-shell";
import { FixedSessionProvider } from "../shell/session";
import { ToastProvider, useToast } from "../ui/primitives";
import { createDemoApi } from "./api";
import { createDemoStore, DEMO_ADMINS } from "./data";

/**
 * 사용자 검수용 데모 콘솔(/admin/demo). 실서버 콘솔과 같은 화면 컴포넌트를 쓰되,
 * 데이터는 이 브라우저 탭 메모리의 합성 데이터뿐이다 — 새로고침하면 처음 상태로 돌아간다(저장소·서버에 남지 않음).
 */
/** 탭마다 새 합성 데이터 저장소를 만든다. 보기 권한(역할)은 setViewer로 바꾼다(데이터는 유지). */
function makeDemoEnv(initial: AdminMe): AdminEnv & { setViewer: (me: AdminMe) => void } {
  let viewer = initial;
  const store = createDemoStore();
  const api = createDemoApi({ store, me: () => viewer });
  return {
    mode: "demo",
    base: "/admin/demo",
    api,
    ops: api.ops,
    setViewer: (me) => {
      viewer = me;
    },
  };
}

const noopSubscribe = () => () => {};

export function DemoConsole({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<AdminMe["role"]>("SUPER_ADMIN");
  const me = useMemo<AdminMe>(() => {
    const a = DEMO_ADMINS.find((x) => x.role === role)!;
    return { id: a.id, name: a.name, role: a.role };
  }, [role]);
  const [env, setEnv] = useState(() => makeDemoEnv(me));
  useEffect(() => {
    env.setViewer(me);
  }, [env, me]);
  const [generation, setGeneration] = useState(0);
  const router = useRouter();
  const reset = useCallback(() => {
    setEnv(makeDemoEnv(me));
    setGeneration((g) => g + 1);
  }, [me]);
  const onLogout = useCallback(async () => {
    reset();
    router.replace("/admin/demo");
  }, [reset, router]);

  // 합성 데이터는 현재 시각 기준으로 만들어지므로 서버 HTML과 맞출 수 없다 → 브라우저에서만 그린다(하이드레이션 불일치 방지).
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  if (!hydrated) return <div className="adm-boot">데모 콘솔을 준비하는 중…</div>;

  return (
    <AdminEnvProvider value={env}>
      <ToastProvider>
        <FixedSessionProvider me={me} onLogout={onLogout}>
          <ConsoleShell key={`${generation}-${role}`} banner={<DemoBanner role={role} onRole={setRole} onReset={reset} />}>
            {children}
          </ConsoleShell>
        </FixedSessionProvider>
      </ToastProvider>
    </AdminEnvProvider>
  );
}

function DemoBanner({ role, onRole, onReset }: { role: AdminMe["role"]; onRole: (r: AdminMe["role"]) => void; onReset: () => void }) {
  const toast = useToast();
  return (
    <div className="adm-demo-bar" role="note" aria-label="데모 환경 안내">
      <span className="adm-demo-tag">데모</span>
      <span className="adm-demo-text">
        검수용 합성 데이터입니다. 실제 서버·DB·결제·고객 정보와 연결되지 않으며, 변경 내용은 이 탭에만 잠시 남습니다.
      </span>
      <span className="adm-spacer" />
      <label className="adm-demo-role">
        <span>보기 권한</span>
        <Select className="adm-select adm-select-sm" value={role} onChange={(e) => onRole(e.target.value as AdminMe["role"])}>
          <option value="SUPER_ADMIN">최고 관리자</option>
          <option value="STAFF">운영 담당자</option>
        </Select>
      </label>
      <button
        type="button"
        className="adm-btn adm-btn-sm"
        onClick={() => {
          onReset();
          toast("데모 데이터를 처음 상태로 되돌렸습니다.");
        }}
      >
        데이터 초기화
      </button>
    </div>
  );
}

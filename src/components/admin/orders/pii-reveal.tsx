"use client";

import { Select } from "../ui/select";
import { useAdminApi } from "../api/context";
import { useEffect, useState } from "react";
import { PII_REASONS, type PiiReason } from "../api/endpoints";
import { PII_REASON } from "../model/labels";
import { useMutation } from "../ui/hooks";
import { ConfirmDialog } from "../ui/primitives";
import { useAdminSession } from "../shell/session";

const FIELD_LABEL = { customerName: "예매자 이름", customerPhone: "연락처" } as const;
/** 원문은 화면 메모리에만 잠시 둔다(저장소·로그 미기록). 일정 시간 후 자동으로 다시 가린다. */
const VISIBLE_MS = 60_000;

/**
 * 개인정보 원문 열람 (POST /admin/orders/{id}/pii-reveal) — SUPER_ADMIN + MFA 인증 세션, 사유 코드 필수.
 * 서버가 감사 로그를 커밋한 뒤에만 값을 돌려준다. 한 번에 한 항목만 열람한다.
 */
export function PiiValue({ orderId, field, masked }: { orderId: string; field: "customerName" | "customerPhone"; masked: string | null }) {
  const api = useAdminApi();
  const { can } = useAdminSession();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<PiiReason>("CUSTOMER_CONTACT");
  const [value, setValue] = useState<string | null>(null);
  const m = useMutation(() => api.revealPii(orderId, field, reason));

  useEffect(() => {
    if (value === null) return;
    const t = setTimeout(() => setValue(null), VISIBLE_MS);
    return () => clearTimeout(t);
  }, [value]);
  useEffect(() => () => setValue(null), []);

  return (
    <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span className={field === "customerPhone" ? "mono" : undefined}>{value ?? masked ?? <span className="muted">—</span>}</span>
      {value !== null ? (
        <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={() => setValue(null)}>
          다시 가리기
        </button>
      ) : (
        can("PII_REVEAL") &&
        masked !== null && (
          <button type="button" className="adm-btn adm-btn-sm" onClick={() => setOpen(true)}>
            원문 보기
          </button>
        )
      )}
      {open && (
        <ConfirmDialog
          title={`${FIELD_LABEL[field]} 원문 열람`}
          description="열람 사유와 함께 감사 로그에 기록됩니다. 업무에 꼭 필요한 경우에만 열람하고, 화면을 캡처하거나 외부로 옮기지 마세요."
          confirmLabel="열람"
          busy={m.busy}
          error={m.error}
          onClose={() => {
            setOpen(false);
            m.reset();
          }}
          onConfirm={async () => {
            const r = await m.run();
            if (r.ok) {
              setValue(r.value.value);
              setOpen(false);
            }
          }}
        >
          <div className="adm-field">
            <label htmlFor="pii-reason">열람 사유</label>
            <Select id="pii-reason" className="adm-select" value={reason} onChange={(e) => setReason(e.target.value as PiiReason)}>
              {PII_REASONS.map((r) => (
                <option key={r} value={r}>
                  {PII_REASON[r]}
                </option>
              ))}
            </Select>
            <span className="adm-hint">원문은 1분 뒤 자동으로 다시 가려집니다. 승인된 권한이 있는 세션에서만 열람할 수 있습니다.</span>
          </div>
        </ConfirmDialog>
      )}
    </span>
  );
}

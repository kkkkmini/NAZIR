import {
  smsHistoryLabel,
  titles,
  type SmsData,
} from "@/shared/manual-sms";
import { formatDateTime } from "../model/format";

export function SmsHistory({ entries }: { entries: SmsData["history"] }) {
  const latest = entries[0];
  if (!latest) return null;
  return (
    <details className="adm-sms-history">
      <summary className="adm-sms-history-summary">
        <span className="adm-sms-history-label">최근 발송 기록</span>
        <span className="adm-sms-history-toggle">
          기록 {entries.length}건
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="m6 9 6 6 6-6"/>
          </svg>
        </span>
        <span className="adm-sms-history-meta">
          <strong>{latest.owner}</strong>
          <time dateTime={latest.at}>{formatDateTime(latest.at, true)}</time>
        </span>
      </summary>
      <ol className="adm-sms-history-timeline">
        {entries.map((entry, i) => (
          <li key={entry.id ?? i} className="adm-sms-history-entry">
            <b>{titles[entry.kind]} · {smsHistoryLabel(entry)}</b>
            <span className="adm-sms-history-meta">
              <span>{entry.owner}</span>
              <time dateTime={entry.at}>{formatDateTime(entry.at, true)}</time>
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

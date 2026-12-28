import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SmsHistory } from "@/components/admin/orders/sms-history";
import type { SmsData } from "@/shared/manual-sms";

const entries: SmsData["history"] = [
  { id: "2", kind: "confirmed", action: "sent", owner: "운영자 B", at: "2026-12-27T08:43:35Z", resending: true },
  { id: "1", kind: "confirmed", action: "record", owner: "운영자 A", at: "2026-12-26T08:43:35Z", resending: false },
];

it("renders a closed history with explicit admin-scoped CSS classes and distinct metadata", () => {
  const markup = renderToStaticMarkup(createElement(SmsHistory, { entries }));
  const css = readFileSync("src/app/admin/admin.css", "utf8");
  for (const name of ["history", "history-summary", "history-label", "history-toggle", "history-meta", "history-timeline", "history-entry"]) {
    expect(markup).toContain('class="adm-sms-' + name + '"');
    expect(css).toContain(".adm .adm-sms-" + name);
  }
  expect(markup).toContain('<details class="adm-sms-history">');
  expect(markup).toContain("<strong>운영자 B</strong>");
  expect(markup).toContain('<time dateTime="2026-12-27T08:43:35Z">');
  expect(markup).toContain("재발송");
  expect(markup).toContain("최초 발송 · 사후 기록");
  expect(css).toContain(".adm .adm-sms-history-summary::-webkit-details-marker");
  expect(css).toContain(".adm .adm-sms-history[open] .adm-sms-history-toggle svg");
});

it("omits a history panel when no entries exist", () => {
  expect(renderToStaticMarkup(createElement(SmsHistory, { entries: [] }))).toBe("");
});

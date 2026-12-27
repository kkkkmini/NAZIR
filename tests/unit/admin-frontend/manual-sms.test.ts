import { it, expect } from "vitest";
import { smsBody, smsUrl, titles, type Kind } from "@/shared/manual-sms";
const sample = {
  name: "예매자",
  number: "NZ-0001",
  date: "2월 12일 오후 4시",
  seats: "A09 (1매)",
  total: 40000,
  received: 30000,
  original: 20000,
  refund: 16000,
  discount: "EARLY_BIRD",
};
it("renders all manual notices with order and amount context", () => {
  for (const k of Object.keys(titles) as Kind[])
    expect(smsBody(k, sample)).toContain(sample.number);
  expect(smsBody("confirmed", sample)).toContain("관람 유의사항");
  expect(smsBody("reminder", sample)).toContain("2시간 전");
  for (const kind of ["confirmed", "reminder"] as const) {
    expect(smsBody(kind, sample)).toContain("만 8세 이상 관람가 (공연일 기준)");
    expect(smsBody(kind, sample)).not.toContain("· 8세 이상 관람가");
  }
  expect(smsBody("short", sample)).toContain("10,000원");
  expect(smsBody("over", { ...sample, received: 45000 })).toContain("5,000원");
  for (const kind of ["requested", "refunded"] as const) {
    const msg = smsBody(kind, sample);
    expect(msg).toContain("4,000원");
    expect(msg).toContain("16,000원");
    expect(msg).not.toContain("40,000원");
  }
});
it("encodes the entire body without adding extra recipients", () => {
  const body = smsBody("confirmed", { ...sample, name: "김 & 이?#" });
  for (const apple of [true, false]) {
    const url = smsUrl("010-0000-0000", body, apple);
    expect(
      url.startsWith("sms:01000000000" + (apple ? "&" : "?") + "body="),
    ).toBe(true);
    expect(decodeURIComponent(url.split("body=")[1])).toBe(body);
  }
});

it("includes the exact refund bank/account/holder in a completion notice only", () => {
  const refundDestination = { bank: "테스트은행", accountNumber: "001234567890", accountHolder: "다른 예금주" };
  const facts = { ...sample, refundDestination };
  const done = smsBody("refunded", facts);
  expect(done).toContain("은행  테스트은행");
  expect(done).toContain("계좌번호  001234567890");
  expect(done).toContain("예금주  다른 예금주");
  for (const kind of ["requested", "confirmed", "reminder", "short", "over"] as const) expect(smsBody(kind, facts)).not.toContain(refundDestination.accountNumber);
  expect(smsBody("refunded", sample)).not.toContain("■ 환불 계좌");
});

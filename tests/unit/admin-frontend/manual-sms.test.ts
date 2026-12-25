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

import { afterEach, describe, expect, it, vi } from "vitest";
import { canCopyRefundDetails, copyRefundText } from "../../../src/components/admin/orders/refund-copy";

afterEach(() => vi.unstubAllGlobals());

describe("refund detail copy availability", () => {
  it("allows copying revealed details both before claiming and when resuming a claimed payout", () => {
    expect(canCopyRefundDetails("ready", false, true)).toBe(true);
    expect(canCopyRefundDetails("sending", false, true)).toBe(true);
  });
  it("disables while loading or updating; completed details remain copyable", () => {
    for (const stage of ["ready", "sending", "success"] as const) {
      expect(canCopyRefundDetails(stage, false, false)).toBe(false);
      expect(canCopyRefundDetails(stage, true, true)).toBe(false);
    }
    expect(canCopyRefundDetails("success", false, true)).toBe(true);
  });
});

describe("refund clipboard", () => {
  const account = "001234567890";
  function legacyClipboard(result: boolean) {
    class Element { focus = vi.fn(); }
    const previous = new Element();
    const field = { value: "", readOnly: false, tabIndex: 0, style: { cssText: "" }, focus: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn(), remove: vi.fn() };
    const execCommand = vi.fn(() => result);
    vi.stubGlobal("HTMLElement", Element);
    vi.stubGlobal("document", { activeElement: previous, createElement: vi.fn(() => field), body: { appendChild: vi.fn() }, execCommand });
    return { field, execCommand, previous };
  }
  it("calls the native clipboard immediately and preserves leading zeroes", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const copied = copyRefundText(account);
    expect(writeText).toHaveBeenCalledWith(account);
    expect(await copied).toBe(true);
  });
  it("falls back when the Clipboard API is missing", async () => {
    vi.stubGlobal("navigator", {});
    const { field, execCommand, previous } = legacyClipboard(true);
    expect(await copyRefundText(account)).toBe(true);
    expect(field.value).toBe(account);
    expect(field.setSelectionRange).toHaveBeenCalledWith(0, account.length);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(field.remove).toHaveBeenCalledOnce();
    expect(previous.focus).toHaveBeenCalledOnce();
  });
  it("reports failure without claiming success when Safari rejects both methods", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("NotAllowedError")) } });
    const { field, execCommand } = legacyClipboard(false);
    expect(await copyRefundText(account)).toBe(false);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(field.remove).toHaveBeenCalledOnce();
  });
});

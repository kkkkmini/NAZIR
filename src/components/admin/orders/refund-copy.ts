// Copying already revealed refund details is read-only. It must not depend on
// who first claimed the payout; beginning/attesting a payout is still separate.
export function canCopyRefundDetails(stage: "ready" | "sending" | "success", busy: boolean, hasDestination: boolean): boolean {
  return (stage === "ready" || stage === "sending" || stage === "success") && !busy && hasDestination;
}

export async function copyRefundText(text: string): Promise<boolean> {
  if (!text) return false;
  // Invoke writeText immediately in the click handler, before any other await:
  // Safari requires a transient user gesture for clipboard access.
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Some in-app browsers deny the Clipboard API. Try the selection fallback.
  }

  const previous = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  field.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;font-size:16px";
  try {
    document.body.appendChild(field);
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, text.length);
    return typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  }
}

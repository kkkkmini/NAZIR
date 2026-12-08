const RESUME_KEY = "nazir.transfer.resume";

export function transferOrderHref(orderId: string) {
  return `/booking/transfer?orderId=${encodeURIComponent(orderId)}`;
}

export function saveTransferRecovery(orderId: string) {
  try {
    sessionStorage.setItem(RESUME_KEY, JSON.stringify({ orderId, savedAt: Date.now() }));
  } catch {}
}

export function readTransferRecovery(): string | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(RESUME_KEY) ?? "null");
    if (typeof value?.orderId === "string" && typeof value.savedAt === "number" && Date.now() - value.savedAt < 10 * 60_000) {
      return value.orderId;
    }
  } catch {}
  return null;
}

export function clearTransferRecovery() {
  try {
    sessionStorage.removeItem(RESUME_KEY);
  } catch {}
}

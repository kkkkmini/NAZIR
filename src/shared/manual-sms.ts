import { CUSTOMER_SUPPORT } from "@/components/site/business-info";
import { DISCOUNT_INFO } from "./launch-discounts";
import { NAZIR_AGE_RATING } from "./launch-policy";
import { venueParking, venueDirectionsUrl } from "@/content/venue";
export const titles = {
  confirmed: "예매 확정",
  reminder: "공연 전날 관람",
  short: "입금액 부족",
  over: "초과 입금",
  requested: "취소 및 환불 접수",
  refunded: "환불 완료",
} as const;
export type Kind = keyof typeof titles;
export const states = {
  waiting: "발송 대기",
  claimed: "처리 중",
  check: "확인 필요",
  sent: "발송 완료",
} as const;
export type Action =
  "claim" | "release" | "sent" | "record" | "resend" | "takeover";
export type Task = {
  orderId: string;
  number: string;
  kind: Kind;
  key: string;
  version: string | null;
  state: keyof typeof states;
  owner: string | null;
  mine: boolean;
  at: string | null;
  name: string;
  phone: string;
  body: string;
  seats: string;
  date: string;
  previouslySent: boolean;
};
export type SmsHistoryEntry = {
  kind: Kind;
  action: Action;
  owner: string;
  at: string;
  // Optional for older API responses or audit entries.
  key?: string | null;
  id?: string | null;
  resending?: boolean | null;
};
export function smsHistoryLabel(entry: SmsHistoryEntry): string {
  const label = entry.resending === true ? "재발송" :
    entry.resending === false ? "최초 발송" : "";
  if (entry.action === "record") return label ? label + " · 사후 기록" : "사후 기록";
  return label || "발송 완료";
}
export function partitionSmsHistory(tasks: Pick<Task, "key" | "kind">[], history: SmsHistoryEntry[]) {
  const byTask = new Map<string, SmsHistoryEntry[]>();
  const remaining: SmsHistoryEntry[] = [];
  for (const entry of history) {
    const task = entry.key && tasks.find(t => t.key === entry.key && t.kind === entry.kind);
    if (!task) {
      remaining.push(entry);
      continue;
    }
    const records = byTask.get(task.key) ?? [];
    records.push(entry);
    byTask.set(task.key, records);
  }
  return { byTask, remaining };
}
export type SmsData = {
  items: Task[];
  pending: number;
  history: SmsHistoryEntry[];
};
export type Facts = {
  number: string;
  date: string;
  seats: string;
  discount: string | null;
  name: string;
  total: number;
  received: number;
  original: number;
  refund: number;
  refundDestination?: { bank: string; accountNumber: string; accountHolder: string };
};
const price = (n: number) => n.toLocaleString("ko-KR") + "원";
const discounts: Record<string, string> = {
  EARLY_BIRD: "얼리버드",
  GROUP: "다인 할인",
  NONE: "일반",
  ...Object.fromEntries(
    Object.entries(DISCOUNT_INFO).map(([key, value]) => [key, value.label]),
  ),
};
export function smsBody(kind: Kind, f: Facts) {
  const header =
    "[뮤지컬 나지르] " +
    titles[kind] +
    " 안내\n\n안녕하세요, " +
    f.name +
    "님.\n";
  const info = "예매번호  " + f.number + "\n관람일시  " + f.date;
  const contact =
    "■ 티켓 문의\n" + CUSTOMER_SUPPORT.phone + "\n" + CUSTOMER_SUPPORT.email;
  const lines: string[] = [];
  if (kind === "confirmed" || kind === "reminder") {
    lines.push(
      kind === "confirmed"
        ? "창작 뮤지컬 《나지르》 예매가 확정되었습니다."
        : "내일은 뮤지컬 《나지르》 관람일입니다.",
      "■ 예매 내역\n" +
        info +
        "\n공연장  루미나아트홀" +
        (kind === "reminder" ? "\n서울특별시 종로구 대학로8가길 52" : "") +
        (f.discount && discounts[f.discount]
          ? "\n예매유형  " + discounts[f.discount]
          : "") +
        "\n좌석  " +
        f.seats +
        "\n공연시간  약 110분 (인터미션 10분 포함)",
      "■ 모바일 티켓\nhttps://nazirticket.com/orders\n예매하신 카카오 계정으로 로그인해 주세요. 입장용 QR은 공연 시작 2시간 전 공개 예정입니다.",
      "■ 관람 유의사항\n· " + NAZIR_AGE_RATING + "\n· 전석 지정석입니다.\n· 공연 30분 전부터 객석 입장이 가능합니다.\n· 공연 시작 후에는 안내원의 안내에 따라 지정된 시간에만 입장할 수 있습니다.\n· 공연 중 촬영과 녹음은 금지됩니다.\n· 물품 및 음식물 반입은 제한됩니다.\n· " + venueParking + (kind === "reminder" ? "\n찾아오시는 길: " + venueDirectionsUrl : ""),
      contact,
      "공연장에서 뵙겠습니다.\n뮤지컬 《나지르》 제작진 드림",
    );
  } else if (kind === "requested" || kind === "refunded") {
    const done = kind === "refunded";
    lines.push(
      done
        ? "요청하신 환불이 완료되었습니다."
        : "예매 취소 및 환불 요청이 접수되었습니다.",
      info +
        "\n취소좌석  " +
        f.seats +
        "\n해당 좌석 결제금액  " +
        price(f.original) +
        "\n취소수수료  " +
        price(f.original - f.refund) +
        "\n" +
        (done ? "환불금액" : "환불예정금액") +
        "  " +
        price(f.refund),
      ...(done && f.refundDestination ? [
        "■ 환불 계좌\n은행  " + f.refundDestination.bank +
        "\n계좌번호  " + f.refundDestination.accountNumber +
        "\n예금주  " + f.refundDestination.accountHolder,
      ] : []),
      done
        ? "신청하신 계좌의 입금 내역을 확인해 주세요."
        : "신청하신 계좌로 영업일 기준 3일 이내에 환불해 드릴 예정입니다.",
      contact,
    );
  } else {
    const short = kind === "short";
    lines.push(
      short
        ? "입금액이 예매금액보다 부족합니다."
        : "예매금액보다 많은 금액이 입금되었습니다.",
      info +
        "\n예매금액  " +
        price(f.total) +
        "\n확인된 입금액  " +
        price(f.received) +
        "\n" +
        (short ? "추가 입금액" : "초과 입금액") +
        "  " +
        price(Math.abs(f.total - f.received)),
      short
        ? "예매 내역에서 입금 가능 여부를 확인한 뒤 기존 계좌로 부족한 금액을 입금해 주세요.\nhttps://nazirticket.com/orders"
        : "초과 입금액 환불을 위해 아래 연락처로 문의해 주세요.",
      contact,
    );
  }
  return header + lines.join("\n\n");
}
export function smsUrl(phone: string, body: string, apple: boolean) {
  return (
    "sms:" +
    phone.replace(/[^0-9+]/g, "") +
    (apple ? "&" : "?") +
    "body=" +
    encodeURIComponent(body)
  );
}

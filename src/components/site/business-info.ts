/** Review values confirmed by the operator. Do not fabricate absent registration information.
 * Removal from the draft display is NOT a determination of exemption from seller disclosure.
 */
export interface BusinessInfoField {
  label: string;
  value: string | null;
}
export const CUSTOMER_SUPPORT = { phone: "010-3927-0703", email: "nazirticket@gmail.com" } as const;
export const BUSINESS_INFO: readonly BusinessInfoField[] = [
  { label: "운영", value: "뮤지컬 나지르 제작진 (PRAY SOUND)" },
  { label: "대표자", value: "정은수" },
  { label: "개인정보 보호책임자", value: "정은수" },
  { label: "고객 문의", value: CUSTOMER_SUPPORT.phone },
  { label: "이메일", value: CUSTOMER_SUPPORT.email },
];
export const PENDING = "확정 후 안내";

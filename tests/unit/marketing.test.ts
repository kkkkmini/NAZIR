import { describe, expect, it } from "vitest";
import { classifyTouch, classifyReferrer, ga4CampaignFields } from "../../src/shared/marketing";
describe("marketing touch normalization",()=>{
  it("keeps campaign codes and never makes up missing tags",()=>{
    expect(classifyTouch({source:"Instagram",medium:"social",campaign:"couple_2027",content:"story-a",referrer:"instagram"})).toEqual({source:"instagram",medium:"social",campaign:"couple_2027",content:"story-a",referrer:"instagram"});
  });
  it("classifies organic, external and unattributed direct separately",()=>{
    expect(classifyTouch({referrer:"google"})?.medium).toBe("organic");
    expect(classifyTouch({referrer:"kakao"})?.medium).toBe("referral");
    expect(classifyTouch({})?.source).toBe("direct");
    expect(classifyTouch({referrer:"internal"})).toBeNull();
  });
  it("maps campaign data for a future GA4 adapter without visitor or order IDs",()=>{
    expect(ga4CampaignFields(classifyTouch({source:"instagram",medium:"social",campaign:"launch"})!)).toEqual({source:"instagram",medium:"social",campaign:"launch"});
  });
  it("rejects email, phone, arbitrary URLs and raw hostnames",()=>{
    expect(classifyTouch({source:"a@example.com",medium:"01012345678",campaign:"https://example.com",content:"name 123",referrer:"example.com"})).toEqual(classifyTouch({}));
    expect(classifyReferrer("https://example.com/?email=a@example.com","https://nazirticket.com")).toBe("other");
    expect(classifyReferrer("https://google.com.evil.example","https://nazirticket.com")).toBe("other");
    expect(classifyReferrer("https://www.google.co.kr/search?q=secret","https://nazirticket.com")).toBe("google");
    expect(classifyReferrer("https://nazirticket.com/orders/secret","https://nazirticket.com")).toBe("internal");
  });
});

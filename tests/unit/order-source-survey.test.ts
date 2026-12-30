import { describe, expect, it } from "vitest";
import { parseSurveySubmission, SURVEY_VERSION } from "../../src/shared/order-source-survey";
const consent={version:SURVEY_VERSION,analytics:true,overseas:true,ageEligible:true};
describe("optional source survey",()=>{
  it("requires separate affirmative consents",()=>{
    expect(parseSurveySubmission({code:"SOCIAL",...consent})).toEqual({code:"SOCIAL",detail:null});
    expect(parseSurveySubmission({code:"SOCIAL",...consent,overseas:false})).toBeNull();
    expect(parseSurveySubmission({code:"SOCIAL",...consent,ageEligible:false})).toBeNull();
    expect(parseSurveySubmission({code:"SOCIAL"})).toBeNull();
  });
  it("validates other, rejects contact-like and unexpected values",()=>{
    expect(parseSurveySubmission({code:"OTHER",detail:"  공연 포스터 ",...consent})).toEqual({code:"OTHER",detail:"공연 포스터"});
    for(const detail of ["","a".repeat(61),"010-1234-5678","a@b.com","https://example.com"]) expect(parseSurveySubmission({code:"OTHER",detail,...consent})).toBeNull();
    expect(parseSurveySubmission({code:"SOCIAL",detail:"unexpected",...consent})).toBeNull();
    expect(parseSurveySubmission({code:"NOPE",...consent})).toBeNull();
    expect(parseSurveySubmission({code:"SEARCH",orderId:"spoof",...consent})).toBeNull();
  });
  it("withdrawal does not need new consent",()=>expect(parseSurveySubmission({withdraw:true})).toEqual({withdraw:true}));
});

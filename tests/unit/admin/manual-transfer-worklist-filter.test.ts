import {describe,expect,it} from "vitest";
import {AMOUNT_REVIEW_UNRESOLVED,WORKLIST_FILTERS,WORKLIST_VIEW_FILTER} from "../../../src/server/admin/manual-transfer-worklist";

describe("manual transfer worklist view isolation",()=>{
 it("guards the complete predicate of every view with the selected view",()=>{
  for(const [view,filter] of Object.entries(WORKLIST_FILTERS)){
   expect(WORKLIST_VIEW_FILTER).toContain(`($4::text='${view}' AND (${filter}))`);
  }
 });
 it("does not let historical amount review records bypass the exceptions view",()=>{
  expect(WORKLIST_VIEW_FILTER).toContain("($4::text='exceptions' AND (reviews.n>0 OR amount_review.id IS NOT NULL))");
 });
 it("does not let unresolved amount reviews bypass the unresolved view",()=>{
  expect(WORKLIST_VIEW_FILTER).toContain("($4::text='unresolved' AND (reviews.unresolved>0 OR ("+AMOUNT_REVIEW_UNRESOLVED+")))");
 });
});

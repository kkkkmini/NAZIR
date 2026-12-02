function validate(data,release=false){
const errors=[],blockers=[];const assert=(v,m)=>{if(!v)errors.push(m)};
const parse=(s)=>{const [header,...rows]=s.trimEnd().split(/\r?\n/).map(l=>l.split(","));assert(new Set(header).size===header.length,"duplicate CSV headers");return rows.map((r,i)=>{assert(r.length===header.length,"CSV width "+i);return Object.fromEntries(header.map((h,j)=>[h,r[j]]))})};
const {show,policy,price,content}=data;const seats=parse(data.seats),sessions=parse(data.sessions),pairs=parse(data.pairs);
const counts=[16,17,21,21,22,22,24,24,19,14],splits=[8,9,12,13,13,14,15,16,11,14];const expected=new Map();counts.forEach((n,i)=>{for(let j=1;j<=n;j++){const row="ABCDEFGHIJ"[i];expected.set("seat-"+row.toLowerCase()+"-"+String(j).padStart(2,"0"),[row,String(j),j<=splits[i]?"LEFT":"RIGHT"])}});const keys=new Set();
assert(seats.length===200&&show.physicalSeatCount===200,"physical count");for(const s of seats){const k=s.proposed_svg_seat_id,e=expected.get(k);assert(!!e&&!keys.has(k)&&e.join("|")===[s.row_label,s.seat_number,s.block].join("|"),"invalid/duplicate seat "+k);keys.add(k)}assert(keys.size===expected.size,"missing seat");
const starts=["2027-02-12T16:00:00+09:00","2027-02-12T20:00:00+09:00","2027-02-13T15:00:00+09:00","2027-02-13T19:00:00+09:00","2027-02-14T15:00:00+09:00","2027-02-14T19:00:00+09:00"];const ss=new Set();const kst=s=>/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+09:00$/.test(s)&&Number.isFinite(Date.parse(s));assert(sessions.length===6&&show.sessionCount===6,"session count");assert(show.runtimeMinutes===110&&show.intermissionMinutes===10&&show.sessionCutoffMinutes===15&&policy.sessionCutoffMinutes===15&&show.admissionMinutesBefore===30,"duration/cutoff contract");sessions.forEach((s,i)=>{assert(s.session_key==="S0"+(i+1)&&s.starts_at_kst===starts[i]&&!ss.has(s.session_key),"session identity");ss.add(s.session_key);for(const [field,offset] of [["ends_at_kst",110],["sales_closes_at_kst",-15],["admission_opens_at_kst",-30]])assert(kst(s[field])&&Date.parse(s[field])-Date.parse(s.starts_at_kst)===offset*60000,"timestamp "+s.session_key+" "+field);if(show.salesOpensAt)assert(kst(show.salesOpensAt)&&s.sales_opens_at_kst===show.salesOpensAt&&Date.parse(show.salesOpensAt)<Date.parse(s.sales_closes_at_kst),"opening mismatch");else assert(!s.sales_opens_at_kst,"unexpected opening")});
assert(policy.maxTicketsPerOrder===10&&policy.cumulativeIdentitySessionLimit===null&&policy.cumulativeLimitMeaning==="NONE"&&policy.holdMinutes===7,"purchase policy");assert(show.salesOpenTargetDate===policy.openingTargetDate&&show.salesOpenTargetDate==="2026-12-25","target date");assert(price.mode==="UNIFORM_ALL_SEATS_ALL_SESSIONS"&&Array.isArray(price.overrides)&&price.overrides.length===0&&price.bookingFeeKRW===0,"uniform price");assert(price.basePrice===show.uniformPriceKRW,"price source mismatch");if(price.basePrice!==null)assert(Number.isSafeInteger(price.basePrice)&&price.basePrice>0,"invalid price");
const seen=new Set(),totals={};const countsBySession={};for(const r of pairs){const k=r.session_key+"|"+r.svg_seat_id;assert(ss.has(r.session_key)&&keys.has(r.svg_seat_id)&&!seen.has(k),"invalid/duplicate pair "+k);seen.add(k);assert(["UNDECIDED","ONLINE","INVITATION","WALKUP","UNAVAILABLE"].includes(r.allocation),"allocation "+k);totals[r.allocation]=(totals[r.allocation]||0)+1;countsBySession[r.session_key]=(countsBySession[r.session_key]||0)+1;const mapped=r.allocation==="UNDECIDED"?"":r.allocation==="ONLINE"?"AVAILABLE":"BLOCKED";assert(r.db_status===mapped,"status "+k);if(r.final_price_krw!=="")assert(price.basePrice!==null&&String(price.basePrice)===r.final_price_krw,"price "+k)}assert(pairs.length===1200&&seen.size===1200&&[...ss].every(k=>countsBySession[k]===200),"pair coverage");
const sourceReserve=new Set(seats.filter(s=>s.basic_fill==="GRAY").map(s=>s.proposed_svg_seat_id));assert(sourceReserve.size===29&&show.initialSeatSheet==="기본"&&show.initialReserveCount===29&&show.initialGeneralCandidateCount===171,"basic sheet baseline");const initialPlan={};for(const r of pairs){const reserve=sourceReserve.has(r.svg_seat_id);assert(r.initial_sale_plan===(reserve?"RESERVE_BLOCKED":"GENERAL_CANDIDATE"),"initial plan "+r.session_key+" "+r.svg_seat_id);if(reserve)assert(r.allocation!=="ONLINE"&&r.db_status!=="AVAILABLE","initial reserve cannot be online "+r.svg_seat_id);const c=initialPlan[r.session_key]??={GENERAL_CANDIDATE:0,RESERVE_BLOCKED:0};if(r.initial_sale_plan in c)c[r.initial_sale_plan]++}assert([...ss].every(k=>initialPlan[k]?.GENERAL_CANDIDATE===171&&initialPlan[k]?.RESERVE_BLOCKED===29),"initial plan count");

if(!show.salesOpensAt)blockers.push("opening timestamp pending");if(price.basePrice===null)blockers.push("price pending");if(pairs.some(r=>r.allocation==="UNDECIDED"||r.final_price_krw===""||r.review_status!=="APPROVED"))blockers.push("allocation/price approval pending");if(seats.some(r=>r.review_status!=="APPROVED"))blockers.push("physical seat approval pending");if(content.publicationScope===null||!content.poster||!content.synopsis)blockers.push("content publication pending");if(policy.releaseAuthorized!==true)blockers.push("release not authorized");return {errors,blockers,counts:{seats:seats.length,sessions:sessions.length,pairs:pairs.length,allocations:totals,initialPlan},ok:errors.length===0&&(!release||blockers.length===0)}}

if (require.main === module) {
  const fs = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const read = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
  const json = (name) => JSON.parse(read(name));
  const data = {
    show: json("show.actual-draft.json"),
    policy: json("operations.actual-draft.json"),
    price: json("pricing.actual-draft.json"),
    content: json("content.actual-draft.json"),
    seats: read("seat-inventory.workbook-draft.csv"),
    sessions: read("sessions.actual-draft.csv"),
    pairs: read("session-inventory.actual-draft.csv"),
  };
  const result = validate(data, process.argv.includes("--release"));
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}

module.exports = { validate };

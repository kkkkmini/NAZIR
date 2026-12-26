import {handleSms} from "../../../src/server/admin/manual-sms";
import {randomBytes,randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,inject,it,vi} from "vitest";
import {PrismaPg} from "@prisma/adapter-pg";
import {PrismaClient} from "../../../src/generated/prisma/client";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "./helpers/pg";
import {bookingFixtures,testRing} from "./helpers/booking";
import {mkSubject,mkAdmin,mkWorld,mkOrder,mkOrderItem,mkHold} from "./helpers/fixtures";
import {createOrder,parseCreateOrderBody} from "../../../src/server/booking/create-order";
import {reportTransfer} from "../../../src/server/booking/manual-transfer-report";
import {idempotencyKeyHash} from "../../../src/server/booking/idempotency";
import {sha256Hex} from "../../../src/server/lib/crypto/hmac";
import {issueCsrfToken} from "../../../src/server/lib/csrf";
import {runBookingTx} from "../../../src/server/booking/tx";
import {encryptMfaSecret} from "../../../src/server/admin/mfa-secret";
import {issuePreviewEmailOtp} from "../../../src/server/admin/session-store";
import {previewEmailOtpConfig} from "../../../src/server/admin/preview-email-otp";
import {handleAdminLogin,handleAdminLogout} from "../../../src/server/admin/auth-route";
import {handleAmountReview,handleManualAttest,handleTransferAdminQueue,handleTransferAdminWrite,handleManualCash,handleManualHealth,handleManualWorkCounts,handleManualExpiryBatch,type TransferAdminDeps} from "../../../src/server/admin/manual-transfer-route";
import {MockMirrorAdapter} from "../../../src/server/outbox/adapter";
import {RecoverableOutboxRepository} from "../../../src/server/outbox/failure-repository";
import {runOutboxBatch} from "../../../src/server/outbox/worker";
import {handleExceptionReturn,} from "../../../src/server/admin/manual-transfer-route";
import {adminDetail,listAdmin,parseList} from "../../../src/server/admin/queries";
import {handleManualRefund} from "../../../src/server/admin/manual-transfer-refund-route";
import {handleCustomerRefund} from "../../../src/server/booking/customer-refund-route";
import {handleManualPreviewSchedule} from "../../../src/server/jobs/manual-preview-schedule";
import {handleExpireOrdersJob} from "../../../src/server/booking/expiry-job-route";
import {decryptPii} from "../../../src/server/lib/crypto/pii";

let db:TestDb,prisma:PrismaClient,fx:ReturnType<typeof bookingFixtures>;
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject("templateDb"));prisma=new PrismaClient({adapter:new PrismaPg({connectionString:db.url})});fx=bookingFixtures(db,()=>prisma);});
afterAll(async()=>{await prisma?.$disconnect();if(db)await destroyTestDb(db);});

it("isolated director email authentication through API handlers, receipt confirmation, partial refund, reconciliation, expiry and logout",async()=>{
 // These are local test fixtures, not a Preview session, real mailbox, bank reference or transfer.
 const env={VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"track-f/manual-transfer-launch",NAZIR_RUNTIME_ENV:"test",NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"true",PAYMENT_PROVIDER:"manual_transfer",IDENTITY_PROVIDER:"kakao",NAZIR_ADMIN_STRICT_MFA:"true",NAZIR_ADMIN_EMAIL_OTP_ENABLED:"true",NAZIR_ADMIN_EMAIL_OTP_TEST_OPERATIONS:"true",NAZIR_ADMIN_EMAIL_OTP_RECIPIENT:"director@example.com",RESEND_API_KEY:"fixture",DATABASE_URL:"postgresql://nazir_transfer_runtime:dummy@ep-wispy-sky-biuik48v.c-5.ap-southeast-1.aws.neon.tech/nazir_manual_transfer_test",DATABASE_URL_UNPOOLED:""};
 const origin="https://fixture.example",binding=randomBytes(32).toString("base64url"),ring=testRing("CSRF"),csrf=issueCsrfToken(ring,binding),key=randomBytes(32);
 let adminCookie="";
 const deps:TransferAdminDeps={enabled:()=>true,accountAlias:()=>"route-test",allowPasswordOnly:"MFA_REQUIRED",tx:fn=>runBookingTx(fx.txDeps(),{name:"test.manual.http",fn}),security:()=>({appOrigin:origin,csrfKeys:ring}),limitLogin:async()=>{},limitMfa:async()=>{},mfaKey:key,piiKeys:()=>fx.orderDeps().piiKeys};
 const request=(path:string,body?:unknown,extra:Record<string,string>={})=>new Request(origin+path,{method:body===undefined?"GET":"POST",headers:{"origin":origin,"sec-fetch-site":"same-origin","x-csrf-token":csrf,"cookie":"__Host-nz_bind="+binding+(adminCookie?"; "+adminCookie:""),"content-type":"application/json",...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const root="/api/v1/admin/manual-transfer",refundPath=root+"/refunds";
 try{
 for(const [k,v] of Object.entries(env))vi.stubEnv(k,v);
 const config=previewEmailOtpConfig(process.env)!;expect(config.manualTransferTest).toBe(true);
 const admin=await mkAdmin(db,{email:config.account,role:"SUPER_ADMIN"});
 await fx.q("UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1",[admin.id,encryptMfaSecret(key,admin.id,randomBytes(20))]);
 let code="";
 expect(await issuePreviewEmailOtp(deps,config.recipient,binding,config,async(_recipient,value)=>{code=value;})).toBe(true);
 expect((await handleManualWorkCounts(request(root+"/work-counts"),deps)).status).toBe(401);
 const login=await handleAdminLogin(request("/api/v1/admin/auth/login",{email:config.recipient,emailCode:code}),deps);
 expect(login.status).toBe(200);adminCookie=login.headers.get("set-cookie")!.split(";")[0];
 expect((await login.json()).role).toBe("SUPER_ADMIN");
 expect((await handleAdminLogin(request("/api/v1/admin/auth/login",{email:config.recipient,emailCode:code}),deps)).status).toBe(401);
 const [proof]=await fx.q("SELECT mfa_verified_at,preview_email_verified_at FROM admin_sessions WHERE admin_id=$1",[admin.id]);expect(proof.mfa_verified_at).toBeNull();expect(proof.preview_email_verified_at).not.toBeNull();

 const world=await fx.world({prices:[40000,40000]}),subject=await mkSubject(db,{subject_key_type:"KAKAO"}),person=await fx.person({subjectId:subject.id,provider:"KAKAO"});
 const input={sessionTokenHash:sha256Hex(person.token),bindingHash:sha256Hex(person.binding),idempotencyKeyHash:idempotencyKeyHash(randomUUID()),request:parseCreateOrderBody({sessionId:world.sessionId,sessionSeatIds:world.seats}),transferContact:{customerName:"테스트 예매자",customerPhone:"01012345678",depositSenderName:"테스트 입금자"}};
 const order=await createOrder({...fx.orderDeps(),allowManualTransfer:true},input),id=order.body.orderId;
 await reportTransfer(fx.txDeps(),id,{tokenHash:input.sessionTokenHash,bindingHash:input.bindingHash});
 const queue=await handleTransferAdminQueue(request(root+"/queue?orderId="+id),deps);
 expect(queue.status).toBe(200);expect(await queue.json()).toMatchObject({items:[{id,phase:"REPORTED",seat_count:2,customerName:"테스트 예매자",contactVerified:false}]});
 const bank={orderId:id,transactionReference:randomUUID(),amountWon:80000,receivedAt:new Date().toISOString()};
 expect((await handleTransferAdminWrite(request(root+"/confirm",bank,{"x-csrf-token":"wrong"}),deps,"confirm")).status).toBe(403);
 expect((await fx.state(id)).status).toBe("PENDING");
 vi.stubEnv("NAZIR_ADMIN_EMAIL_OTP_TEST_OPERATIONS","false");
 expect((await handleTransferAdminWrite(request(root+"/confirm",bank),deps,"confirm")).status).toBe(401);
 vi.stubEnv("NAZIR_ADMIN_EMAIL_OTP_TEST_OPERATIONS","true");
 const approved=await handleTransferAdminWrite(request(root+"/confirm",bank),deps,"confirm");expect(approved.status).toBe(200);expect(await approved.json()).toMatchObject({kind:"sold",tickets:[expect.any(Object),expect.any(Object)]});
 expect(await (await handleTransferAdminWrite(request(root+"/confirm",bank),deps,"confirm")).json()).toMatchObject({kind:"already_applied"});
 const initial=await handleManualRefund(request(refundPath+"?orderId="+id),deps);
 expect(initial.status).toBe(200);const view=await initial.json();expect(view.seats).toHaveLength(2);
 await fx.q("SELECT pg_sleep(0.02)");
 const prepare={action:"prepare",orderId:id,orderItemIds:[view.seats[0].id],intake:{receivedAt:new Date().toISOString(),channel:"EMAIL",physicalStatus:"NOT_COLLECTED_CONFIRMED",customerVerified:true}};
 const idem=randomUUID(),headers={"idempotency-key":idem};
 const prepared=await handleManualRefund(request(refundPath,prepare,headers),deps);expect(prepared.status).toBe(200);const refund=await prepared.json();
 expect(await (await handleManualRefund(request(refundPath,prepare,headers),deps)).json()).toEqual(refund);
 const claim={action:"claim",orderId:id,refundId:refund.id};
 expect((await handleManualRefund(request(refundPath,{...claim,orderId:randomUUID()}),deps)).status).toBe(404);
 expect(await (await handleManualRefund(request(refundPath,claim),deps)).json()).toMatchObject({status:"VERIFYING",changed:true});
 await fx.q("SELECT pg_sleep(0.02)");
 const verify={...claim,action:"verify",transactionReference:randomUUID(),amountWon:40000,sentAt:new Date().toISOString()};
 expect((await handleManualRefund(request(refundPath,{...verify,amountWon:39999}),deps)).ok).toBe(false);
 expect(await (await handleManualRefund(request(refundPath,verify),deps)).json()).toMatchObject({status:"COMPLETED",changed:true,orderStatus:"PAID",releasedSeats:1});
 expect(await (await handleManualRefund(request(refundPath,verify),deps)).json()).toMatchObject({status:"COMPLETED",changed:false});
 const cash=await handleManualCash(request(root+"/cash"),deps);expect(cash.status).toBe(200);expect(await cash.json()).toMatchObject({totals:{receiptCount:1,receivedWon:"80000",ticketRefundedWon:"40000",recordedNetWon:"40000",inconsistentCount:0}});
 const [tickets]=await fx.q("SELECT count(*) FILTER(WHERE t.status='ISSUED')::int AS issued,count(*) FILTER(WHERE t.status='VOID')::int AS voided FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=$1",[id]);expect(tickets).toEqual({issued:1,voided:1});
 const csv=await handleManualCash(request(root+"/cash?format=csv"),deps);expect(csv.headers.get("content-type")).toContain("text/csv");expect(await csv.text()).not.toContain("01012345678");
 const health=await handleManualHealth(request(root+"/health"),deps);expect(health.status).toBe(200);expect(await health.json()).toMatchObject({orderMismatch:0,holdMismatch:0,ticketMismatch:0,quotaMismatch:0,missingHistory:0});

 // Human attestation does not manufacture bank receipt identity or time.
 const w2=await fx.world({prices:[40000]}),s2=await mkSubject(db,{subject_key_type:"KAKAO"}),p2=await fx.person({subjectId:s2.id,provider:"KAKAO"});
 const o2=await createOrder({...fx.orderDeps(),allowManualTransfer:true},{...input,sessionTokenHash:sha256Hex(p2.token),bindingHash:sha256Hex(p2.binding),idempotencyKeyHash:idempotencyKeyHash(randomUUID()),request:parseCreateOrderBody({sessionId:w2.sessionId,sessionSeatIds:w2.seats})});
 const quick={orderId:o2.body.orderId,amountWon:40000,assertion:"MATCHED_TIMELY_UNUSED_DEPOSIT"};
 expect((await handleManualAttest(request(root+"/attest",{...quick,amountWon:39999}),deps)).ok).toBe(false);
 expect((await handleManualAttest(request(root+"/attest",quick,{"x-csrf-token":"wrong"}),deps)).status).toBe(403);
 const approvals=await Promise.all([1,2].map(()=>handleManualAttest(request(root+"/attest",quick),deps)));
 expect((await Promise.all(approvals.map(x=>x.json()))).map(x=>x.kind).sort()).toEqual(["already_applied","sold"]);
 const sms=root+"/sms",smsPost=(body:unknown)=>handleSms(request(sms,body),deps);
 const orderId=quick.orderId;
 const tasks=await (await handleSms(request(sms+"?orderId="+orderId),deps)).json();
 expect(tasks).toMatchObject({items:[{kind:"confirmed",state:"waiting",phone:"01012345678"}]});
 expect(tasks.items[0].body).toContain("관람 유의사항");
 const lock={orderId,key:tasks.items[0].key,action:"claim",version:null};
 expect((await handleSms(request(sms,lock,{"x-csrf-token":"wrong"}),deps)).status).toBe(403);
 const race=await Promise.all([smsPost(lock),smsPost(lock)]);
 expect(race.filter(r=>r.ok)).toHaveLength(1);
 const owned=await race.find(r=>r.ok)!.json();
 expect(owned.items[0].state).toBe("claimed");
 const sent={...lock,action:"sent",version:owned.items[0].version};
 expect(await (await smsPost(sent)).json()).toMatchObject({items:[{state:"sent"}]});
 expect((await smsPost(sent)).ok).toBe(false);
 const all=await (await handleSms(request(sms),deps)).json();
 expect(JSON.stringify(all)).not.toContain("01012345678");
 expect(all.items).toEqual(expect.arrayContaining([expect.objectContaining({orderId:id,kind:"refunded"})]));
 const [proof2]=await fx.q("SELECT p.bank_receipt_id,p.manual_attestation_id,a.order_id,a.amount::text AS amount FROM payments p JOIN manual_payment_attestations a ON a.id=p.manual_attestation_id WHERE p.order_id=$1",[quick.orderId]);expect(proof2).toMatchObject({bank_receipt_id:null,manual_attestation_id:expect.any(String),order_id:quick.orderId,amount:"40000"});
 expect(await (await handleManualCash(request(root+"/cash"),deps)).json()).toMatchObject({totals:{receiptCount:1,receivedWon:"80000",attestedCount:1,attestedWon:"40000",attestedNetWon:"40000"},items:expect.arrayContaining([expect.objectContaining({evidenceKind:"OPERATOR_ATTESTATION",receivedAt:null,receivedWon:"40000"})])});
 expect(await (await handleManualWorkCounts(request(root+"/work-counts"),deps)).json()).toMatchObject({reported:0,refunds:0,completed:2});
 expect(await (await handleTransferAdminQueue(request(root+"/queue?view=completed"),deps)).json()).toMatchObject({items:expect.arrayContaining([expect.objectContaining({id,completed_at:expect.any(String)}),expect.objectContaining({id:quick.orderId,completed_at:expect.any(String)})])});
 // The new human-confirmation path must also support an entire refund lifecycle.
 const qview=await (await handleManualRefund(request(refundPath+"?orderId="+quick.orderId),deps)).json();
 expect(qview.seats).toHaveLength(1);
 await fx.q("SELECT pg_sleep(0.02)");
 const qprep=await handleManualRefund(request(refundPath,{...prepare,orderId:quick.orderId,orderItemIds:[qview.seats[0].id],intake:{...prepare.intake,receivedAt:new Date().toISOString()}},{"idempotency-key":randomUUID()}),deps);
 expect(qprep.status).toBe(200);const qr=await qprep.json();
 const qc={action:"claim",orderId:quick.orderId,refundId:qr.id};
 expect(await (await handleManualRefund(request(refundPath,qc),deps)).json()).toMatchObject({status:"VERIFYING",changed:true});
 expect(await (await handleManualRefund(request(refundPath,qc),deps)).json()).toMatchObject({status:"VERIFYING",changed:false});
 expect(await (await handleManualWorkCounts(request(root+"/work-counts"),deps)).json()).toMatchObject({refunds:1});
 await fx.q("SELECT pg_sleep(0.02)");
 const qverify={...qc,action:"verify",transactionReference:randomUUID(),amountWon:40000,sentAt:new Date().toISOString()};
 expect((await handleManualRefund(request(refundPath,{...qverify,transactionReference:verify.transactionReference}),deps)).ok).toBe(false);
 expect(await (await handleManualRefund(request(refundPath,qverify),deps)).json()).toMatchObject({status:"COMPLETED",changed:true,orderStatus:"REFUNDED",releasedSeats:1});
 expect(await (await handleManualRefund(request(refundPath,qverify),deps)).json()).toMatchObject({status:"COMPLETED",changed:false});
 expect(await (await handleManualCash(request(root+"/cash"),deps)).json()).toMatchObject({totals:{receivedWon:"80000",recordedNetWon:"40000",attestedWon:"40000",attestedRefundedWon:"40000",attestedNetWon:"0",inconsistentCount:0}});
 expect(await (await handleManualHealth(request(root+"/health"),deps)).json()).toMatchObject({orderMismatch:0,holdMismatch:0,ticketMismatch:0,quotaMismatch:0,missingHistory:0});
 // A later bank observation might be the original human-confirmed deposit. Never automatically return it.
 const qbank={orderId:quick.orderId,transactionReference:randomUUID(),amountWon:40000,receivedAt:new Date().toISOString()};
 const ambiguous=await (await handleTransferAdminWrite(request(root+"/confirm",qbank),deps,"confirm")).json();
 expect(ambiguous).toMatchObject({kind:"exception",reason:"ATTESTED_ORDER_REVIEW"});
 expect((await handleExceptionReturn(request(root+"/exception-return",{action:"claim",orderId:quick.orderId,receiptId:ambiguous.receiptId}),deps)).ok).toBe(false);
 expect(await fx.state(quick.orderId)).toMatchObject({status:"REFUNDED",holds:["CONVERTED"]});
 // No external Sheets access: exercise the same real scoped outbox repository and a mock transport.
 const domain=async()=>({state:await fx.state(quick.orderId),payments:await fx.q("SELECT id,status,approved_amount,refunded_amount FROM payments WHERE order_id=$1",[quick.orderId]),tickets:await fx.q("SELECT t.id,t.status FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=$1",[quick.orderId])});
 const before=await domain(),policy={leaseMs:60000,maxAttempts:3,baseDelayMs:60000,maxDelayMs:120000};
 const repo=new RecoverableOutboxRepository(fx.q,quick.orderId);
 expect(await runOutboxBatch(repo,{async apply(){throw new Error("simulated external outage");}},policy,10)).toMatchObject({claimed:1,retry:1});
 expect(await domain()).toEqual(before);
 await fx.q("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND status='RETRY'",[quick.orderId]);
 const mirror=new MockMirrorAdapter();
 expect(await runOutboxBatch(repo,mirror,policy,10)).toMatchObject({claimed:3,sent:3});
 expect(mirror.read(o2.body.orderNumber)).toMatchObject({version:BigInt(3),fields:{status:"REFUNDED",originalSeatCount:1,refundedSeatCount:1,validTicketCount:0,primaryApproved:40000,primaryRefunded:40000,primaryRemaining:0}});
 expect(await runOutboxBatch(repo,mirror,policy,10)).toMatchObject({claimed:0});
 expect(await domain()).toEqual(before);
 expect(await fx.q("SELECT status FROM outbox_events WHERE aggregate_id=$1 ORDER BY aggregate_version",[id])).toEqual([{status:"PENDING"},{status:"PENDING"},{status:"PENDING"}]);

 // Cancel the still-issued seat on the original order, then actually reserve it again.
 const customerDeps={enabled:()=>true,security:deps.security,tx:()=>fx.txDeps(),piiKeys:deps.piiKeys};
 function customerRequest(body?:unknown,extra:Record<string,string>={},viewer=person){
  return request("/api/v1/orders/"+id+"/refunds",body,{
   cookie:"__Host-nz_bind="+viewer.binding+"; __Host-nz_idv="+viewer.token,
   "x-csrf-token":issueCsrfToken(ring,viewer.binding),...extra,
  });
 }
 const otherOwner=await handleCustomerRefund(customerRequest(undefined,{},p2),id,"read",customerDeps);
 expect(otherOwner.status).toBe(404);
 const overview=await (await handleCustomerRefund(customerRequest(),id,"read",customerDeps)).json();
 expect(overview.seats).toHaveLength(1);
 const selection={orderItemIds:[overview.seats[0].id]};
 const quote=await (await handleCustomerRefund(customerRequest(selection),id,"quote",customerDeps)).json();
 expect(quote).toMatchObject({total:40000,fee:0,feeRate:0,quoteToken:expect.any(String)});
 const destination={bank:"테스트 은행",accountNumber:"012-345-6789",accountHolder:"테스트 예금주",reason:"테스트 사유"};
 const submission={...selection,...destination,quoteToken:quote.quoteToken};
 const refundHeaders={"idempotency-key":randomUUID()};
 expect((await handleCustomerRefund(customerRequest(submission,{...refundHeaders,"x-csrf-token":"wrong"}),id,"request",customerDeps)).status).toBe(403);
 const changedQuote=quote.quoteToken.replace(/^\d+:/, "1111111111111:");
 expect((await handleCustomerRefund(customerRequest({...submission,quoteToken:changedQuote},refundHeaders),id,"request",customerDeps)).ok).toBe(false);
 const attempts=await Promise.all([1,2].map(()=>handleCustomerRefund(customerRequest(submission,refundHeaders),id,"request",customerDeps)));
 expect(attempts.map(result=>result.status)).toEqual([200,200]);
 const [customerRefund,replay]=await Promise.all(attempts.map(result=>result.json()));
 expect(customerRefund).toEqual(replay);
 expect(customerRefund).toMatchObject({amount:40000,original:40000,fee:0});
 const readOrderStatus=()=>deps.tx(tx=>adminDetail(tx,"orders",id,deps.piiKeys));
 const readOrders=(status:string)=>deps.tx(tx=>listAdmin(tx,"orders",parseList("orders",new URLSearchParams({status})),deps.piiKeys));
 expect(await readOrderStatus()).toMatchObject({status:"PAID",activeSeatRefundStatus:"REQUESTED"});
 expect((await readOrders("REFUND_ACTIVE")).items).toContainEqual(expect.objectContaining({id,activeSeatRefundStatus:"REQUESTED"}));
 expect((await readOrders("MANUAL_CONFIRMED")).items).not.toContainEqual(expect.objectContaining({id}));
 const payoutView=await (await handleManualRefund(request(refundPath+"?orderId="+id),deps)).json();
 expect(payoutView.refunds.find((r:{id:string})=>r.id===customerRefund.id)).toMatchObject({amountWon:"40000",originalAmountWon:"40000",feeWon:"0"});
 expect((await handleCustomerRefund(customerRequest(submission,{"idempotency-key":randomUUID()}),id,"request",customerDeps)).ok).toBe(false);
 const [saved]=await fx.q(`SELECT r.refund_destination_encrypted AS encrypted,r.status,p.refunded_amount::int AS paid,
   s.status AS seat_status,s.sold_order_item_id,t.status AS ticket_status,q.counted_seats,s.id AS seat_id
   FROM refunds r JOIN payments p ON p.id=r.payment_id JOIN refund_items ri ON ri.refund_id=r.id
   JOIN order_items i ON i.id=ri.order_item_id JOIN session_seats s ON s.id=i.session_seat_id
   JOIN tickets t ON t.order_item_id=i.id JOIN orders o ON o.id=r.order_id
   JOIN purchase_quotas q ON q.identity_subject_id=o.identity_subject_id AND q.show_session_id=o.show_session_id
   WHERE r.id=$1`,[customerRefund.id]);
 expect(saved).toMatchObject({status:"REQUESTED",paid:40000,seat_status:"AVAILABLE",sold_order_item_id:null,ticket_status:"VOID",counted_seats:0});
 expect(saved.encrypted).not.toContain("0123456789");
 expect(JSON.parse(decryptPii(deps.piiKeys(),"refunds.destination",saved.encrypted))).toEqual({
  refundId:customerRefund.id,...destination,accountNumber:"0123456789",
 });
 expect(JSON.stringify(await (await handleCustomerRefund(customerRequest(),id,"read",customerDeps)).json())).not.toContain("0123456789");
 expect(await (await handleManualHealth(request(root+"/health"),deps)).json()).toMatchObject({quotaMismatch:0,ticketMismatch:0});
 const newOrder=await createOrder({...fx.orderDeps(),allowManualTransfer:true},{...input,
  sessionTokenHash:sha256Hex(p2.token),bindingHash:sha256Hex(p2.binding),idempotencyKeyHash:idempotencyKeyHash(randomUUID()),
  request:parseCreateOrderBody({sessionId:world.sessionId,sessionSeatIds:[saved.seat_id]}),
 });
 expect(newOrder.body.orderId).not.toBe(id);
 const customerClaim={action:"begin-payout",orderId:id,refundId:customerRefund.id};
 expect(await (await handleManualRefund(request(refundPath,{...customerClaim,action:"payout-details"}),deps)).json()).toEqual({bank:destination.bank,accountHolder:destination.accountHolder,accountNumber:"0123456789"});
 expect((await handleManualRefund(request(refundPath,{...customerClaim,action:"attest"}),deps)).ok).toBe(false);
 expect((await handleManualRefund(request(refundPath,{...customerClaim,action:"withdraw"}),deps)).ok).toBe(false);
 expect(await (await handleManualRefund(request(refundPath,customerClaim),deps)).json()).toMatchObject({status:"VERIFYING",changed:true});
 expect(await readOrderStatus()).toMatchObject({activeSeatRefundStatus:"VERIFYING"});
 expect((await handleManualRefund(request(refundPath,{...customerClaim,action:"reveal-destination"}),deps)).status).toBe(401);
 await fx.q("SELECT pg_sleep(0.02)");
 const customerEvidence={...customerClaim,action:"attest"};
 expect(await (await handleManualRefund(request(refundPath,customerEvidence),deps)).json()).toMatchObject({status:"COMPLETED",orderStatus:"REFUNDED",releasedSeats:0});
 expect(await readOrderStatus()).toMatchObject({status:"REFUNDED",activeSeatRefundStatus:null});
 expect((await readOrders("REFUND_ACTIVE")).items).not.toContainEqual(expect.objectContaining({id}));
 expect(await (await handleManualRefund(request(refundPath,customerEvidence),deps)).json()).toMatchObject({status:"COMPLETED",changed:false});
 const completedDetails=await handleManualRefund(request(refundPath,{...customerClaim,action:"payout-details"}),deps);
 expect(completedDetails.headers.get("cache-control")).toBe("no-store");
 expect(await completedDetails.json()).toEqual({bank:destination.bank,accountHolder:destination.accountHolder,accountNumber:"0123456789"});
 expect(await fx.q("SELECT refund_destination_encrypted FROM refunds WHERE id=$1",[customerRefund.id])).toEqual([{refund_destination_encrypted:saved.encrypted}]);
 const completedView=await (await handleManualRefund(request(refundPath+"?orderId="+id),deps)).json();
 expect(completedView.refunds).toContainEqual(expect.objectContaining({id:customerRefund.id,status:"COMPLETED",hasDestination:true}));
 expect(JSON.stringify(completedView)).not.toContain("0123456789");
 expect((await handleManualRefund(request(refundPath,{...customerClaim,action:"payout-details",orderId:newOrder.body.orderId}),deps)).ok).toBe(false);
 const smsAfter=await (await handleSms(request(root+"/sms?orderId="+id),deps)).json();
 const completedSms=smsAfter.items.find((t:{key:string})=>t.key==="refunded:"+customerRefund.id);
 expect(completedSms.body).toContain("계좌번호  0123456789");
 expect(completedSms.body).toContain("예금주  "+destination.accountHolder);
 expect(completedSms.body).toContain("은행  "+destination.bank);
 expect(smsAfter.items.find((t:{key:string})=>t.key==="refunded:"+refund.id).body).not.toContain("0123456789");
 const smsList=await (await handleSms(request(root+"/sms"),deps)).json();
 expect(JSON.stringify(smsList)).not.toContain("0123456789");
 expect(await fx.state(newOrder.body.orderId)).toMatchObject({status:"PENDING",holds:["ACTIVE"]});

 // Admin cancellation: same released-seat transaction, separate refund obligation.
 const rebookId=newOrder.body.orderId;
 expect((await handleManualAttest(request(root+"/attest",{...quick,orderId:rebookId}),deps)).ok).toBe(true);
 const adminView=await (await handleManualRefund(request(refundPath+"?orderId="+rebookId),deps)).json();expect(adminView.seats).toHaveLength(1);
 const adminCancel={action:"cancel",orderId:rebookId,orderItemIds:[adminView.seats[0].id],reason:"관리자 테스트 취소"};
 const adminHeaders={"idempotency-key":randomUUID()};
 expect((await handleManualRefund(request(refundPath,adminCancel,{...adminHeaders,"x-csrf-token":"wrong"}),deps)).status).toBe(403);
 const cancelled=await handleManualRefund(request(refundPath,adminCancel,adminHeaders),deps);expect(cancelled.status).toBe(200);const adminRefund=await cancelled.json();
 expect(await (await handleManualRefund(request(refundPath,adminCancel,adminHeaders),deps)).json()).toEqual(adminRefund);
 expect((await handleManualRefund(request(refundPath,adminCancel,{"idempotency-key":randomUUID()}),deps)).ok).toBe(false);
 expect(await fx.q("SELECT r.requested_by_admin_id,r.status,r.refund_destination_encrypted,t.status AS ticket_status,s.status AS seat_status FROM refunds r JOIN refund_items ri ON ri.refund_id=r.id JOIN order_items i ON i.id=ri.order_item_id JOIN tickets t ON t.order_item_id=i.id JOIN session_seats s ON s.id=i.session_seat_id WHERE r.id=$1",[adminRefund.id])).toEqual([{requested_by_admin_id:admin.id,status:"REQUESTED",refund_destination_encrypted:null,ticket_status:"VOID",seat_status:"AVAILABLE"}]);
 const adminClaim={action:"begin-payout",orderId:rebookId,refundId:adminRefund.id};
 expect((await handleManualRefund(request(refundPath,adminClaim),deps)).ok).toBe(false);
 const accountRegistration={...adminClaim,action:"register-destination",bank:"테스트은행",accountNumber:"123-456-7890",accountHolder:"테스트예금주"};
 expect(await (await handleManualRefund(request(refundPath,accountRegistration),deps)).json()).toEqual({registered:true});
 expect((await handleManualRefund(request(refundPath,accountRegistration),deps)).ok).toBe(false);
 expect((await handleManualRefund(request(refundPath,{...adminClaim,action:"withdraw"}),deps)).ok).toBe(false);
 expect(await (await handleManualRefund(request(refundPath,adminClaim),deps)).json()).toMatchObject({status:"VERIFYING",changed:true});
 await fx.q("SELECT pg_sleep(0.02)");
 expect(await (await handleManualRefund(request(refundPath,{...adminClaim,action:"attest"}),deps)).json()).toMatchObject({status:"COMPLETED",orderStatus:"REFUNDED",releasedSeats:0});
 expect(await (await handleManualRefund(request(refundPath,{...adminClaim,action:"payout-details"}),deps)).json()).toEqual({bank:accountRegistration.bank,accountHolder:accountRegistration.accountHolder,accountNumber:"1234567890"});
 expect(await (await handleManualHealth(request(root+"/health"),deps)).json()).toMatchObject({quotaMismatch:0,ticketMismatch:0});

 // Historical fixtures only; do not alter immutable timestamps of a created order.
 async function historical(reported:boolean){
  const w=await mkWorld(db),at=new Date(Date.now()-1260000);
  const o=await mkOrder(db,w.ref(w.u1,w.is1),{payment_mode:"MANUAL_TRANSFER",total_amount:40000,created_at:at,deposit_due_at:new Date(at.getTime()+600000),hold_expires_at:new Date(at.getTime()+1200000),deposit_reported_at:reported?new Date(at.getTime()+660000):null});
  const i=await mkOrderItem(db,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id},{price:40000});
  await mkHold(db,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id},{status:reported?"CONFIRMING":"ACTIVE"});
  await fx.q("UPDATE purchase_quotas SET counted_seats=1 WHERE identity_subject_id=$1 AND show_session_id=$2",[w.u1.id,w.s1.id]);
  return o.id as string;
 }
 const due=await historical(false),protectedId=await historical(true);
 const expire=()=>handleManualExpiryBatch(request(root+"/expire-batch",{confirm:true}),deps);
 expect(await (await expire()).json()).toMatchObject({scanned:1,expired:1,releasedSeats:1,failed:0,authorizationEnded:false});
 expect(await (await expire()).json()).toMatchObject({scanned:0,expired:0});
 expect(await fx.state(due)).toMatchObject({status:"EXPIRED",holds:["EXPIRED"]});
 expect(await fx.state(protectedId)).toMatchObject({status:"PENDING",holds:["CONFIRMING"]});
 const scheduledDue=await historical(false);
 const cronSecret=randomBytes(32).toString("base64url");
 const scheduleEnv={...env,CRON_SECRET:cronSecret,NAZIR_TRANSFER_CRON_SECRET:cronSecret,
  NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"true",NAZIR_TRANSFER_SCHEDULE_PATH_ENABLED:"true"};
 const schedule=(authorization:string)=>{
  const cronRequest=new Request(origin+"/api/v1/internal/jobs/manual-preview",{headers:{authorization}});
  return handleManualPreviewSchedule(cronRequest,scheduleEnv,
   ()=>handleExpireOrdersJob(cronRequest,{cronSecret:()=>cronSecret,scope:()=>"manual",tx:()=>fx.txDeps()}),
   async()=>{throw new Error("Sheets must remain disabled");});
 };
 expect((await schedule("Bearer wrong")).status).toBe(401);
 expect(await fx.state(scheduledDue)).toMatchObject({status:"PENDING",holds:["ACTIVE"]});
 expect(await (await schedule("Bearer "+cronSecret)).json()).toEqual({results:[{name:"expire-orders",ok:true}]});
 expect(await fx.state(scheduledDue)).toMatchObject({status:"EXPIRED",holds:["EXPIRED"]});
 expect(await fx.state(protectedId)).toMatchObject({status:"PENDING",holds:["CONFIRMING"]});
 expect((await handleManualAttest(request(root+"/attest",{...quick,orderId:due}),deps)).ok).toBe(false);
 expect(await fx.state(due)).toMatchObject({status:"EXPIRED",holds:["EXPIRED"]});
 // Independent amount-only workflow: preserve the legacy bank-evidence and direct attestation tests above.
 const {unresolved:baselineUnresolved}=await (await handleManualWorkCounts(request(root+"/work-counts"),deps)).json();
 const amountWorld=await fx.world({prices:[40000]}),amountSubject=await mkSubject(db,{subject_key_type:"KAKAO"}),amountPerson=await fx.person({subjectId:amountSubject.id,provider:"KAKAO"});
 const amountOrder=await createOrder({...fx.orderDeps(),allowManualTransfer:true},{...input,sessionTokenHash:sha256Hex(amountPerson.token),bindingHash:sha256Hex(amountPerson.binding),idempotencyKeyHash:idempotencyKeyHash(randomUUID()),request:parseCreateOrderBody({sessionId:amountWorld.sessionId,sessionSeatIds:amountWorld.seats})});
 const amountQuick={...quick,orderId:amountOrder.body.orderId};
 const draft={orderId:amountQuick.orderId,expectedId:null,action:"record",amountWon:30000};
 expect((await handleAmountReview(request(root+"/amount-review",draft,{"x-csrf-token":"wrong"}),deps)).status).toBe(403);
 const first=await handleAmountReview(request(root+"/amount-review",draft),deps);expect(first.status).toBe(200);const review=await first.json();
 expect((await fx.state(amountQuick.orderId)).status).toBe("PENDING");
 expect((await handleManualAttest(request(root+"/attest",amountQuick),deps)).ok).toBe(false);
 expect((await handleAmountReview(request(root+"/amount-review",draft),deps)).ok).toBe(false);
 expect(await (await handleTransferAdminQueue(request(root+"/queue?orderId="+amountQuick.orderId),deps)).json()).toMatchObject({amountReview:{id:review.id,amountWon:"30000"}});
 expect(await (await handleManualWorkCounts(request(root+"/work-counts"),deps)).json()).toMatchObject({unresolved:baselineUnresolved+1});
 const correctionResponse=await handleAmountReview(request(root+"/amount-review",{...draft,action:"correct",expectedId:review.id,amountWon:29000}),deps);expect(correctionResponse.status).toBe(200);const correction=await correctionResponse.json();expect(correction.amountWon).toBe("29000");
 const amountNextResponse=await handleAmountReview(request(root+"/amount-review",{...draft,expectedId:correction.id,amountWon:45000}),deps);expect(amountNextResponse.status).toBe(200);const amountNext=await amountNextResponse.json();
 expect((await handleManualAttest(request(root+"/attest",{...amountQuick,reviewId:amountNext.id}),deps)).ok).toBe(false);
 const amountClaimResponse=await handleAmountReview(request(root+"/amount-review",{orderId:amountQuick.orderId,expectedId:amountNext.id,action:"claim_return"}),deps);expect(amountClaimResponse.status).toBe(200);const amountClaim=await amountClaimResponse.json();expect(amountClaim.returnPendingWon).toBe("5000");
 expect((await handleAmountReview(request(root+"/amount-review",{orderId:amountQuick.orderId,expectedId:amountNext.id,action:"claim_return"}),deps)).ok).toBe(false);
 const amountFinalResponse=await handleAmountReview(request(root+"/amount-review",{orderId:amountQuick.orderId,expectedId:amountClaim.id,action:"verify_return"}),deps);expect(amountFinalResponse.status).toBe(200);const amountFinal=await amountFinalResponse.json();expect(amountFinal.returnedWon).toBe("5000");
 const amountApprovals=await Promise.all([1,2].map(()=>handleManualAttest(request(root+"/attest",{...amountQuick,reviewId:amountFinal.id}),deps)));
 expect((await Promise.all(amountApprovals.map(x=>x.json()))).map(x=>x.kind).sort()).toEqual(["already_applied","sold"]);
 expect(await fx.state(amountQuick.orderId)).toMatchObject({status:"PAID"});
 expect((await handleTransferAdminWrite(request(root+"/confirm",{orderId:amountQuick.orderId,transactionReference:randomUUID(),amountWon:40000,receivedAt:new Date().toISOString()}),deps,"confirm")).ok).toBe(false);
 expect(await fx.q("SELECT bank_receipt_id FROM payments WHERE order_id=$1",[amountQuick.orderId])).toEqual([{bank_receipt_id:null}]);
 expect(await (await handleManualWorkCounts(request(root+"/work-counts"),deps)).json()).toMatchObject({unresolved:baselineUnresolved});
 expect((await handleAdminLogout(request("/api/v1/admin/auth/logout",{}),deps)).status).toBe(204);
 expect((await handleManualCash(request(root+"/cash"),deps)).status).toBe(401);
 }finally{vi.unstubAllEnvs();}
},30000);

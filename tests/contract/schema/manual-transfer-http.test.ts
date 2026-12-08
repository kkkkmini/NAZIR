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
import {handleManualAttest,handleTransferAdminQueue,handleTransferAdminWrite,handleManualCash,handleManualHealth,handleManualWorkCounts,handleManualExpiryBatch,type TransferAdminDeps} from "../../../src/server/admin/manual-transfer-route";
import {handleManualRefund} from "../../../src/server/admin/manual-transfer-refund-route";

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
 const [proof2]=await fx.q("SELECT p.bank_receipt_id,p.manual_attestation_id,a.order_id,a.amount::text AS amount FROM payments p JOIN manual_payment_attestations a ON a.id=p.manual_attestation_id WHERE p.order_id=$1",[quick.orderId]);expect(proof2).toMatchObject({bank_receipt_id:null,manual_attestation_id:expect.any(String),order_id:quick.orderId,amount:"40000"});
 expect(await (await handleManualCash(request(root+"/cash"),deps)).json()).toMatchObject({totals:{receiptCount:1,receivedWon:"80000",attestedCount:1,attestedWon:"40000",attestedNetWon:"40000"},items:expect.arrayContaining([expect.objectContaining({evidenceKind:"OPERATOR_ATTESTATION",receivedAt:null,receivedWon:"40000"})])});
 expect(await (await handleManualWorkCounts(request(root+"/work-counts"),deps)).json()).toMatchObject({reported:0,refunds:0,completed:2});
 expect(await (await handleTransferAdminQueue(request(root+"/queue?view=completed"),deps)).json()).toMatchObject({items:expect.arrayContaining([expect.objectContaining({id,completed_at:expect.any(String)}),expect.objectContaining({id:quick.orderId,completed_at:expect.any(String)})])});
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
 expect((await handleAdminLogout(request("/api/v1/admin/auth/logout",{}),deps)).status).toBe(204);
 expect((await handleManualCash(request(root+"/cash"),deps)).status).toBe(401);
 }finally{vi.unstubAllEnvs();}
},30000);

import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,inject,it,vi} from "vitest";
import {PrismaPg} from "@prisma/adapter-pg";
import {PrismaClient} from "../../../src/generated/prisma/client";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "./helpers/pg";
import {bookingFixtures} from "./helpers/booking";
import {mkSubject} from "./helpers/fixtures";
import {createOrder,parseCreateOrderBody} from "../../../src/server/booking/create-order";
import {reportTransfer} from "../../../src/server/booking/manual-transfer-report";
import {idempotencyKeyHash} from "../../../src/server/booking/idempotency";
import {sha256Hex} from "../../../src/server/lib/crypto/hmac";
import {writeOrderSourceSurvey} from "../../../src/server/marketing/order-source-survey";

vi.mock("../../../src/shared/marketing",async importOriginal=>({...await importOriginal<typeof import("../../../src/shared/marketing")>(),MARKETING_RETENTION_END:"2099-03-17T00:00:00+09:00"}));
let db:TestDb,prisma:PrismaClient,fx:ReturnType<typeof bookingFixtures>;
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject("templateDb"));prisma=new PrismaClient({adapter:new PrismaPg({connectionString:db.url})});fx=bookingFixtures(db,()=>prisma);});
afterAll(async()=>{await prisma?.$disconnect();if(db)await destroyTestDb(db);});

it("only accepts a reported order owned by the authenticated Kakao customer, upserts one row and withdraws independently",async()=>{
 const world=await fx.world({prices:[40000,40000]}),subject=await mkSubject(db,{subject_key_type:"KAKAO"}),person=await fx.person({subjectId:subject.id,provider:"KAKAO"});
 const input={sessionTokenHash:sha256Hex(person.token),bindingHash:sha256Hex(person.binding),idempotencyKeyHash:idempotencyKeyHash(randomUUID()),request:parseCreateOrderBody({sessionId:world.sessionId,sessionSeatIds:world.seats}),transferContact:{customerName:"테스트 예매자",customerPhone:"01012345678",depositSenderName:"테스트 입금자"}};
 const order=await createOrder({...fx.orderDeps(),allowManualTransfer:true},input),id=order.body.orderId;
 const credentials={tokenHash:input.sessionTokenHash,bindingHash:input.bindingHash};
 const answer={code:"SOCIAL" as const,detail:null};
 await expect(writeOrderSourceSurvey(fx.txDeps(),id,credentials,answer)).rejects.toMatchObject({code:"NOT_FOUND"});
 await reportTransfer(fx.txDeps(),id,credentials);
 const another=await fx.person({subjectId:(await mkSubject(db,{subject_key_type:"KAKAO"})).id,provider:"KAKAO"});
 await expect(writeOrderSourceSurvey(fx.txDeps(),id,{tokenHash:sha256Hex(another.token),bindingHash:sha256Hex(another.binding)},answer)).rejects.toMatchObject({code:"NOT_FOUND"});
 await writeOrderSourceSurvey(fx.txDeps(),id,credentials,answer);
 await writeOrderSourceSurvey(fx.txDeps(),id,credentials,{code:"OTHER",detail:"공연 포스터"});
 expect(await prisma.marketingOrderSurvey.count({where:{orderId:id}})).toBe(1);
 expect(await prisma.marketingOrderSurvey.findUnique({where:{orderId:id}})).toMatchObject({sourceCode:"OTHER",detail:"공연 포스터"});
 await writeOrderSourceSurvey(fx.txDeps(),id,credentials,{withdraw:true});
 expect(await prisma.marketingOrderSurvey.count({where:{orderId:id}})).toBe(0);
 expect((await fx.state(id)).status).toBe("PENDING");
});

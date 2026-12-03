import {randomBytes,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {PrismaPg} from "@prisma/adapter-pg";
import {afterAll,beforeAll,expect,inject,it} from "vitest";
import {PrismaClient} from "../../../src/generated/prisma/client";
import {buildPgPoolConfig} from "../../../src/server/db/pg-adapter";
import {loadDbPoolConfig} from "../../../src/server/config/db-pool-config";
import {loadSecurityConfig} from "../../../src/server/lib/secrets";
import {issueCsrfToken} from "../../../src/server/lib/csrf";
import {BINDING_COOKIE,IDENTITY_SESSION_COOKIE} from "../../../src/server/lib/cookies";
import {handleMockBrowserPayment} from "../../../src/server/payments/mock-browser-route";
import type {RuntimeConfig} from "../../../src/server/config/runtime-config";
import {MockMirrorAdapter} from "../../../src/server/outbox/adapter";
import {RecoverableOutboxRepository} from "../../../src/server/outbox/failure-repository";
import {runOutboxBatch} from "../../../src/server/outbox/worker";
import {inspectConsistency} from "../../../src/server/outbox/consistency";
import {runExpiryBatch} from "../../../src/server/booking/expiry-job";
import {privateDbFingerprint} from "../../../src/server/ops/private-db-fingerprint";
import type {SqlExecutor} from "../../../src/server/db/sql";
import {bookingFixtures,type BookingPerson} from "./helpers/booking";
import {paymentStartRateLimit} from "./helpers/fixtures";
import {cloneTestDb,createDatabase,destroyTestDb,newThrowawayName,resolveTestServer,TestDb} from "./helpers/pg";

const server=resolveTestServer();
const origin="http://localhost:3000";
const security=loadSecurityConfig({NAZIR_APP_ORIGIN:origin,NAZIR_CSRF_KEYS:`v1:${randomBytes(32).toString("base64url")}`,NAZIR_CSRF_KEY_CURRENT:"v1"},"test");
const config:RuntimeConfig={runtimeEnv:"test",runtimeEnvAssumed:false,payment:{kind:"mock",stage:"MOCK",toss:null,methods:{enabled:["CARD"],cardCompanies:["SHINHAN"]}},identity:{kind:"mock",stage:"MOCK",nice:null},mockControlRoutesEnabled:true};
let db:TestDb,prisma:PrismaClient,fx:ReturnType<typeof bookingFixtures>;
beforeAll(async()=>{
  // Logical restore is never performed against a remote server, even if another test enables remote DBs.
  if(!["localhost","127.0.0.1","::1","[::1]"].includes(new URL(server.adminUrl).hostname))throw new Error("PRIVATE_OPS_TEST_LOCAL_ONLY");
  db=await cloneTestDb(server,inject("templateDb"));
  prisma=new PrismaClient({adapter:new PrismaPg(buildPgPoolConfig(db.url,"DATABASE_URL",{...loadDbPoolConfig({},"test"),poolMax:12}))});
  fx=bookingFixtures(db,()=>prisma);
});
afterAll(async()=>{if(prisma)await prisma.$disconnect();if(db)await destroyTestDb(db);});
function pay(p:BookingPerson,orderId:string,key:string,csrf=true){
  return handleMockBrowserPayment(new Request(origin+"/api/v1/mock/orders/"+orderId+"/pay",{
    method:"POST",headers:{"content-type":"application/json",origin,cookie:`${BINDING_COOKIE}=${p.binding}; ${IDENTITY_SESSION_COOKIE}=${p.token}`,"x-csrf-token":csrf?issueCsrfToken(security.csrfKeys,p.binding):"invalid","idempotency-key":key},body:JSON.stringify({methodType:"CARD"}),
  }),orderId,{enabled:()=>true,config:()=>config,start:{security:()=>security,payment:()=>({tx:fx.txDeps(),provider:"mock",clientKey:null,variantKey:null,methods:config.payment.methods,rateLimit:paymentStartRateLimit,appOrigin:origin})}});
}
const sqlOf=(target:TestDb):SqlExecutor=>async<T>(q:string,p:unknown[])=>(await target.query(q,p)).rows as T[];
it("runs authorized mock checkout, duplicate prevention, expiry, outbox and actual logical restore against PostgreSQL",async()=>{
  const w=await fx.world(),p=await fx.person(),stranger=await fx.person();
  const order=await fx.createFor(p,w,w.seats.slice(0,2));
  const id=order.body.orderId as string,key=randomUUID();
  expect((await pay(p,id,key,false)).status).toBe(403);
  expect((await pay(stranger,id,key)).status).toBe(404);
  expect((await fx.q("SELECT count(*)::int AS n FROM payments WHERE order_id=$1",[id]))[0].n).toBe(0);
  const responses=await Promise.all([pay(p,id,key),pay(p,id,key)]);
  expect(responses.every(r=>r.ok)).toBe(true);
  expect((await pay(p,id,key)).ok).toBe(true);
  const [sale]=await fx.q(`SELECT o.status,o.order_number,
    (SELECT count(*)::int FROM payments WHERE order_id=o.id AND status='SUCCEEDED' AND role='PRIMARY') AS paid,
    (SELECT count(*)::int FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=o.id) AS tickets,
    (SELECT count(*)::int FROM session_seats s JOIN order_items i ON i.session_seat_id=s.id WHERE i.order_id=o.id AND s.status='SOLD') AS sold
    FROM orders o WHERE id=$1`,[id]);
  expect(sale).toMatchObject({status:"PAID",paid:1,tickets:2,sold:2});
  const expired=await fx.createFor(await fx.person(),w,[w.seats[2]]);
  await fx.makeDue(expired.body.orderId as string);
  expect(await runExpiryBatch(fx.txDeps())).toMatchObject({expired:1,releasedSeats:1,failed:0});
  expect((await fx.state(expired.body.orderId as string)).status).toBe("EXPIRED");
  const sql=sqlOf(db),repo=new RecoverableOutboxRepository(sql),mirror=new MockMirrorAdapter();
  const policy={leaseMs:60000,maxAttempts:8,baseDelayMs:15000,maxDelayMs:120000};
  expect(await runOutboxBatch(repo,mirror,policy,20)).toMatchObject({sent:4,retry:0,dead:0,lostLease:0});
  expect(mirror.read(sale.order_number)).toMatchObject({version:BigInt(2),fields:{status:"PAID"}});
  expect(await runOutboxBatch(repo,mirror,policy,20)).toMatchObject({claimed:0});
  expect(await inspectConsistency(sql,"test")).toMatchObject({quotaMismatches:0,seatMismatches:0,orderMismatches:0});
  // Restore the populated database, not a schema-only template. No remote credentials or external network.
  const [{major}]=await sql<{major:number}>("SELECT current_setting('server_version_num')::int / 10000 AS major",[]);
  const container=process.env.NAZIR_CI_POSTGRES_CONTAINER;
  if(container&&(!/^[a-f0-9]{12,64}$/.test(container)||process.env.GITHUB_ACTIONS!=="true"))throw new Error("INVALID_CI_POSTGRES_CONTAINER");
  const command=(tool:string,args:string[],env:NodeJS.ProcessEnv,input?:Buffer)=>{
    const executable=container?"docker":tool;
    const argv=container?["exec","-i","-e","PGPASSWORD","-e","PGTZ",container,tool,...args]:args;
    return execFileSync(executable,argv,{env,input,stdio:"pipe",timeout:30000,maxBuffer:32*1024*1024});
  };
  for(const tool of ["pg_dump","pg_restore"]){
    const version=command(tool,["--version"],{...process.env,PGPASSWORD:"",PGTZ:"UTC"}).toString("utf8");
    expect(Number(version.match(/PostgreSQL\) (\d+)/)?.[1]),"backup client major must match database server").toBe(major);
  }
  const restored=new TestDb(server,newThrowawayName());
  let created=false;
  try{
    await createDatabase(server,restored.name);created=true;
    const run=(tool:string,args:string[],url:string,input?:Buffer)=>{
      const u=new URL(url);
      return command(tool,[...args,"-h",container?"127.0.0.1":u.hostname,"-p",container?"5432":u.port||"5432","-U",decodeURIComponent(u.username),"-d",decodeURIComponent(u.pathname.slice(1))],{
        ...process.env,PGPASSWORD:decodeURIComponent(u.password),PGTZ:"UTC",
      },input);
    };
    const archive=run("pg_dump",["--format=custom"],db.url);
    expect(archive.subarray(0,5).toString("ascii")).toBe("PGDMP");
    run("pg_restore",["--exit-on-error"],restored.url,archive);
    const original=await privateDbFingerprint(sql),copy=await privateDbFingerprint(sqlOf(restored));
    expect(original.tables.orders.count).toBe(2);
    expect(original.tables.tickets.count).toBe(2);
    expect(copy).toEqual(original);
  }finally{if(created)await destroyTestDb(restored);else await restored.close();}
},120000);

it("rejects new orders and payment starts in the final fifteen minutes without changing existing hold or order",async()=>{
 const w=await fx.world(),p=await fx.person();
 const key=randomUUID();
 const order=await fx.createFor(p,w,[w.seats[0]],{key}),id=order.body.orderId as string;
 const before=await fx.state(id);
 await fx.q("UPDATE show_sessions SET starts_at=clock_timestamp()+interval '15 minutes' WHERE id=$1",[w.sessionId]);
 expect((await fx.createFor(p,w,[w.seats[0]],{key})).body.orderId).toBe(id);
 await expect(fx.createFor(await fx.person(),w,[w.seats[1]])).rejects.toMatchObject({code:"SALES_NOT_OPEN"});
 const result=await pay(p,id,randomUUID());expect(result.status).toBe(422);
 expect(await result.json()).toMatchObject({error:{code:"SALES_NOT_OPEN"}});
 expect(await fx.state(id)).toEqual(before);
 expect((await fx.q("SELECT count(*)::int AS n FROM payments WHERE order_id=$1",[id]))[0].n).toBe(0);
 });

import {Client} from "pg";
import {canonicalDatabaseHost,parseDatabaseUrl} from "../config/database-config";
import {PHASE1_DATABASE_HOST} from "../config/phase1-protected-qa";
import {loadKeyring} from "../lib/secrets";
import {GoogleServiceAuth} from "./google-service-auth";
import {backupRequests,readOperationalBackup,type Grid} from "./operational-backup";
import {CHECKIN_SHEET_ID,CHECKIN_SHEET_TITLE,checkinAppendRequest} from "./operational-checkin";
import type {SqlExecutor} from "../db/sql";

export function backupEnabled(env:NodeJS.ProcessEnv=process.env){
 return env.NAZIR_BACKUP_ENABLED==="true"&&env.VERCEL_ENV==="production"&&env.VERCEL_GIT_COMMIT_REF==="release/phase1"&&env.NAZIR_RUNTIME_ENV==="production";
}

export async function syncOperationalBackup(){
 const env=process.env;
 if(env.NAZIR_BACKUP_ENABLED!=="true"||(env.VERCEL_ENV&&!backupEnabled(env)))throw Error("BACKUP_DISABLED");
 const url=env.NAZIR_BACKUP_DATABASE_URL,db=parseDatabaseUrl(url,"NAZIR_BACKUP_DATABASE_URL");
 if(db.host!==PHASE1_DATABASE_HOST||canonicalDatabaseHost(db.host)!==PHASE1_DATABASE_HOST||db.database!=="nazir_production"||db.user!=="nazir_backup_reader"||db.port!=="5432"||!url)throw Error("BACKUP_DB_TARGET_INVALID");
 const parsed=new URL(url);
 if(parsed.searchParams.get("sslmode")!=="verify-full")throw Error("BACKUP_TLS_REQUIRED");
 const id=env.NAZIR_BACKUP_SPREADSHEET_ID;
 if(!id||! /^[A-Za-z0-9_-]{20,}$/.test(id)||id!==env.NAZIR_BACKUP_APPROVED_SPREADSHEET_ID||id!=="1xXRpCVHZ3LdVZ_ILbEXpjgkwOssyNel-XYnVc2lle9M")throw Error("BACKUP_SHEET_TARGET_INVALID");
 const email=env.NAZIR_BACKUP_GOOGLE_CLIENT_EMAIL,key=env.NAZIR_BACKUP_GOOGLE_PRIVATE_KEY;
 if(!email||!key||email!=="nazir-sheets-production@nazir-2027.iam.gserviceaccount.com")throw Error("BACKUP_AUTH_INVALID");
 const ring=loadKeyring(env,"NAZIR_PII_ENC");
 const auth=new GoogleServiceAuth({clientEmail:email,privateKey:key,timeoutMs:5000});
 const client=new Client({connectionString:url,connectionTimeoutMillis:5000,statement_timeout:16000,query_timeout:18000,application_name:"nazir-operational-backup"});
 await client.connect();
 try{
 await client.query("SET lock_timeout = '12s'");
 await client.query("SELECT pg_advisory_lock(16299122,16001)");
 const identity=await client.query("SELECT current_database() AS db,current_user AS role");
 if(identity.rows[0]?.db!=="nazir_production"||identity.rows[0]?.role!=="nazir_backup_reader")throw Error("BACKUP_DB_IDENTITY_INVALID");
 const token=await auth.getToken();
 const base="https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(id);
 const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const metadata=await fetch(base+"?fields=spreadsheetId,sheets(properties(sheetId,title,gridProperties))",{headers,signal:AbortSignal.timeout(5000),redirect:"error"});
 if(!metadata.ok)throw Error("BACKUP_METADATA_FAILED");
 const sheet=await metadata.json() as {spreadsheetId:string;sheets:{properties:Grid}[]};
 if(sheet.spreadsheetId!==id||!sheet.sheets?.some(s=>s.properties.title==="비상 운영"))throw Error("BACKUP_MANUAL_TAB_MISSING");
 const sql:SqlExecutor=async<T>(query:string,params:unknown[]) => (await client.query(query,params)).rows as T[];
 await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 let tabs;
 try{tabs=await readOperationalBackup(sql,ring);await client.query("COMMIT");}catch(e){await client.query("ROLLBACK");throw e;}
 const grids=sheet.sheets.map(s=>s.properties);
 const bookingGrid=grids.find(g=>g.title==="예매 명단");
 const bookingWidth=tabs.find(t=>t.name==="예매 명단")?.rows[0]?.length??0;
 const currentWidth=bookingGrid?.gridProperties?.columnCount??0;
 const expansion=bookingGrid?.gridProperties&&currentWidth<bookingWidth
  ? [{appendDimension:{sheetId:bookingGrid.sheetId,dimension:"COLUMNS",length:bookingWidth-currentWidth}}] : [];
 if(expansion.length&&bookingGrid?.gridProperties) bookingGrid.gridProperties.columnCount=bookingWidth;
 const requests=[...expansion,...backupRequests(tabs,grids)];
 const result=await fetch(base+":batchUpdate",{method:"POST",headers,body:JSON.stringify({requests}),signal:AbortSignal.timeout(12000),redirect:"error"});
 if(!result.ok)throw Error("BACKUP_WRITE_FAILED");
 const response=await result.json() as {spreadsheetId?:string;replies?:unknown[]};
 if(response.spreadsheetId!==id||response.replies?.length!==requests.length)throw Error("BACKUP_WRITE_UNVERIFIED");
 console.log("BACKUP_SYNC_SUCCESS");
 // Admission is an optional, append-only operational view. Never let it
 // invalidate the successful raw backup or rewrite an operator's checkboxes.
 const checkin=sheet.sheets.map(s=>s.properties).find(s=>s.sheetId===CHECKIN_SHEET_ID&&s.title===CHECKIN_SHEET_TITLE);
 if(checkin)try{
  const range=encodeURIComponent("'현장 입장'!C7:E20006");
  const existing=await fetch(base+"/values/"+range+"?valueRenderOption=UNFORMATTED_VALUE",{headers,signal:AbortSignal.timeout(5000),redirect:"error"});
  if(!existing.ok)throw Error("CHECKIN_READ_FAILED");
  const payload=await existing.json() as {values?:unknown[][]};
  const append=checkinAppendRequest(tabs,checkin,payload.values??[]);
  if(append){
   const write=await fetch(base+":batchUpdate",{method:"POST",headers,body:JSON.stringify({requests:[append]}),signal:AbortSignal.timeout(8000),redirect:"error"});
   if(!write.ok)throw Error("CHECKIN_WRITE_FAILED");
   const result=await write.json() as {spreadsheetId?:string;replies?:unknown[]};
   if(result.spreadsheetId!==id||result.replies?.length!==1)throw Error("CHECKIN_WRITE_UNVERIFIED");
  }
 }catch{console.error("BACKUP_CHECKIN_SYNC_FAILED");}
 return {orders:tabs[0].rows.length-1,refunds:tabs[2].rows.length-1,seats:tabs[3].rows.length-1};
 }finally{await client.end();}
}


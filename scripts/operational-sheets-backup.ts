import {Client} from "pg";
import {canonicalDatabaseHost,parseDatabaseUrl} from "../src/server/config/database-config";
import {PHASE1_DATABASE_HOST} from "../src/server/config/phase1-protected-qa";
import {loadKeyring} from "../src/server/lib/secrets";
import {GoogleServiceAuth} from "../src/server/outbox/google-service-auth";
import {backupRequests,readOperationalBackup,type Grid} from "../src/server/outbox/operational-backup";
import type {SqlExecutor} from "../src/server/db/sql";

async function main(){
 const env=process.env;
 if(env.NAZIR_BACKUP_ENABLED!=="true")throw Error("BACKUP_DISABLED");
 const url=env.NAZIR_BACKUP_DATABASE_URL,db=parseDatabaseUrl(url,"NAZIR_BACKUP_DATABASE_URL");
 if(db.host!==PHASE1_DATABASE_HOST||canonicalDatabaseHost(db.host)!==PHASE1_DATABASE_HOST||db.database!=="nazir_production"||db.user!=="nazir_backup_reader"||db.port!=="5432"||!url)throw Error("BACKUP_DB_TARGET_INVALID");
 const parsed=new URL(url);
 if(parsed.searchParams.get("sslmode")!=="verify-full")throw Error("BACKUP_TLS_REQUIRED");
 const id=env.NAZIR_BACKUP_SPREADSHEET_ID;
 if(!id||! /^[A-Za-z0-9_-]{20,}$/.test(id)||id!==env.NAZIR_BACKUP_APPROVED_SPREADSHEET_ID)throw Error("BACKUP_SHEET_TARGET_INVALID");
 const email=env.NAZIR_BACKUP_GOOGLE_CLIENT_EMAIL,key=env.NAZIR_BACKUP_GOOGLE_PRIVATE_KEY;
 if(!email||!key||email==="nazir-sheets-preview@nazir-2027.iam.gserviceaccount.com")throw Error("BACKUP_AUTH_INVALID");
 const ring=loadKeyring(env,"NAZIR_PII_ENC");
 const auth=new GoogleServiceAuth({clientEmail:email,privateKey:key,timeoutMs:10000});
 const client=new Client({connectionString:url,connectionTimeoutMillis:10000,statement_timeout:15000,query_timeout:20000,application_name:"nazir-operational-backup"});
 await client.connect();
 try{
 const lock=await client.query("SELECT pg_try_advisory_lock(16299122,16001) AS locked");
 if(!lock.rows[0]?.locked){console.log("BACKUP_SKIPPED_BUSY");return;}
 const identity=await client.query("SELECT current_database() AS db,current_user AS role");
 if(identity.rows[0]?.db!=="nazir_production"||identity.rows[0]?.role!=="nazir_backup_reader")throw Error("BACKUP_DB_IDENTITY_INVALID");
 const token=await auth.getToken();
 const base="https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(id);
 const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const metadata=await fetch(base+"?fields=spreadsheetId,sheets(properties(sheetId,title,gridProperties))",{headers,signal:AbortSignal.timeout(10000),redirect:"error"});
 if(!metadata.ok)throw Error("BACKUP_METADATA_FAILED");
 const sheet=await metadata.json() as {spreadsheetId:string;sheets:{properties:Grid}[]};
 if(sheet.spreadsheetId!==id||!sheet.sheets?.some(s=>s.properties.title==="비상 운영"))throw Error("BACKUP_MANUAL_TAB_MISSING");
 const sql:SqlExecutor=async<T>(query:string,params:unknown[]) => (await client.query(query,params)).rows as T[];
 await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 let tabs;
 try{tabs=await readOperationalBackup(sql,ring);await client.query("COMMIT");}catch(e){await client.query("ROLLBACK");throw e;}
 const requests=backupRequests(tabs,sheet.sheets.map(s=>s.properties));
 const result=await fetch(base+":batchUpdate",{method:"POST",headers,body:JSON.stringify({requests}),signal:AbortSignal.timeout(25000),redirect:"error"});
 if(!result.ok)throw Error("BACKUP_WRITE_FAILED");
 const response=await result.json() as {spreadsheetId?:string;replies?:unknown[]};
 if(response.spreadsheetId!==id||response.replies?.length!==requests.length)throw Error("BACKUP_WRITE_UNVERIFIED");
 console.log("BACKUP_SYNC_SUCCESS");
 }finally{await client.end();}
}
main().catch(()=>{console.error("BACKUP_SYNC_FAILED");process.exitCode=1;});

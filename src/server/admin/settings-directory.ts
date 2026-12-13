import { isValidToken } from "../lib/cookies";
import { requireAdminInTx } from "./session-store";
import { type AdminRouteDeps, response, unauthorized, unavailable, failure, token } from "./auth-route";
import { managedEmailEnabled, MANAGED_EMAIL_PASSWORD } from "./preview-email-otp";
import { decryptPii } from "../lib/crypto/pii";
import { loadKeyring } from "../lib/secrets";
import type { SqlExecutor } from "../db/sql";

/** Directory only: no credentials, session tokens, or other administrators' email for STAFF. */
export async function listSettingsDirectory(tx: SqlExecutor, actor: {id:string;role:string}, managed=false) {
  if(managed){
    const rows=await tx<{id:string;name:string;role:string;active:boolean;lastLoginAt:Date|null;email:string|null;phoneEncrypted:string|null;managed:boolean}>(`SELECT id,name,role,is_active AS active,last_login_at AS "lastLoginAt", CASE WHEN $1::boolean OR id=$2::uuid THEN email ELSE NULL END AS email, CASE WHEN $1::boolean OR id=$2::uuid THEN phone_encrypted ELSE NULL END AS "phoneEncrypted", (password_hash=$3) AS managed FROM admins ORDER BY is_active DESC,name,id`,[actor.role==="SUPER_ADMIN",actor.id,MANAGED_EMAIL_PASSWORD]);
    const ring=loadKeyring(process.env,"NAZIR_PII_ENC");
    return rows.map(({phoneEncrypted,...row})=>({...row,phone:phoneEncrypted?decryptPii(ring,"admins.phone",phoneEncrypted):null}));
  }
  return tx(`SELECT id,name,role,is_active AS active,last_login_at AS "lastLoginAt",
    CASE WHEN $1::boolean OR id=$2::uuid THEN email ELSE NULL END AS email
    FROM admins ORDER BY is_active DESC,name,id`,[actor.role==="SUPER_ADMIN",actor.id]);
}
export async function handleSettingsDirectory(request:Request,deps:AdminRouteDeps):Promise<Response>{
  try {
    if(!deps.allowPasswordOnly)return unavailable();
    const t=token(request);if(!isValidToken(t))return unauthorized();
    const managed=managedEmailEnabled(process.env);
    const rows=await deps.tx(async tx=>{
      const actor=await requireAdminInTx(tx,t,"READ",deps.allowPasswordOnly);
      return actor?listSettingsDirectory(tx,actor,managed):null;
    });
    return rows?response({items:rows,managed},200):unauthorized();
  } catch(e){return failure(e);}
}

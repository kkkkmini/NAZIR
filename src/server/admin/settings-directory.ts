import { isValidToken } from "../lib/cookies";
import { requireAdminInTx } from "./session-store";
import { type AdminRouteDeps, response, unauthorized, unavailable, failure, token } from "./auth-route";
import { previewEmailOtpConfig } from "./preview-email-otp";
import type { SqlExecutor } from "../db/sql";

/** Directory only: no credentials, session tokens, or other administrators' email for STAFF. */
export async function listSettingsDirectory(tx: SqlExecutor, actor: {id:string;role:string}) {
  return tx(`SELECT id,name,role,is_active AS active,last_login_at AS "lastLoginAt",
    CASE WHEN $1::boolean OR id=$2::uuid THEN email ELSE NULL END AS email
    FROM admins ORDER BY is_active DESC,name,id`,[actor.role==="SUPER_ADMIN",actor.id]);
}
export async function handleSettingsDirectory(request:Request,deps:AdminRouteDeps):Promise<Response>{
  try {
    if(!deps.allowPasswordOnly)return unavailable();
    const t=token(request);if(!isValidToken(t))return unauthorized();
    const rows=await deps.tx(async tx=>{
      const actor=await requireAdminInTx(tx,t,"READ",deps.allowPasswordOnly);
      return actor?listSettingsDirectory(tx,actor):null;
    });
    if(!rows)return unauthorized();
    const config=previewEmailOtpConfig(process.env);
    // Only substitute a visible legacy alias; the existing SQL already hides other staff emails.
    const items=(rows as {email?:string|null;[key:string]:unknown}[]).map(row=>config&&row.email===config.account?{...row,email:config.recipient}:row);
    return response({items},200);
  } catch(e){return failure(e);}
}

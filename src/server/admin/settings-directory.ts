import { isValidToken } from "../lib/cookies";
import { requireAdminInTx } from "./session-store";
import { type AdminRouteDeps, response, unauthorized, unavailable, failure, token } from "./auth-route";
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
    return rows?response({items:rows},200):unauthorized();
  } catch(e){return failure(e);}
}

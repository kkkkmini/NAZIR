import {operationalEnvironment} from "../outbox/operational-config";
/** Compatibility mode of existing injected auth dependencies: true permits development
 * enrollment/password-only sessions, false disables admin, strict requires enrolled MFA.
 */
export type AdminAccess = boolean|"MFA_REQUIRED";
export function resolveAdminAccess(env:Record<string,string|undefined>,validMfaKey:boolean):AdminAccess{
 const runtime=operationalEnvironment(env);
 if(runtime==="production")return false;
 if(env.NAZIR_ADMIN_STRICT_MFA==="true")return validMfaKey?"MFA_REQUIRED":false;
 // Never permit password-only on a deployed Preview even when NAZIR_RUNTIME_ENV=test.
 return runtime==="local"||runtime==="test";
}

import { mac } from "./hmac";
import type { Keyring } from "../secrets";
import { keyVersionNumber, type SubjectKeyCandidate } from "./subject-key";
export const KAKAO_SUBJECT_KEY_TYPE="KAKAO" as const;
/** Namespace and purpose deliberately distinct from DI. Never store raw account IDs. */
export function kakaoSubjectKeyCandidates(ring:Keyring,appId:string,userId:string):SubjectKeyCandidate[]{
 if(!/^[1-9][0-9]{0,19}$/.test(appId)||!/^[1-9][0-9]{0,19}$/.test(userId))throw new Error("invalid Kakao account identifier");
 return [...ring.keys].map(([version,key])=>({version:keyVersionNumber(version),hash:mac(key,"subject-kakao-account",appId+":"+userId).toString("base64url"),current:version===ring.currentVersion})).sort((a,b)=>Number(b.current)-Number(a.current)||b.version-a.version);
}

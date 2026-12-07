import {connection} from "next/server";
import {handleKakaoStart} from "@/server/identity/kakao-flow";
import {kakaoAppDeps} from "@/server/identity/kakao-app-deps";
export async function POST(request:Request){await connection();return handleKakaoStart(request,kakaoAppDeps);}

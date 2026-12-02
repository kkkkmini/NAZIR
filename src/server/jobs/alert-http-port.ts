import type { AlertMessage, AlertPort } from "./alert-delivery";

type Env = Record<string,string|undefined>;
export function isolatedAlertPort(env:Env, request:typeof fetch=fetch):AlertPort {
  if(env.NAZIR_RUNTIME_ENV!=="test" || env.NAZIR_TEST_ALERT_HTTP_ENABLED!=="true" || env.VERCEL_ENV==="production") throw new Error("TEST_ALERT_DISABLED");
  const endpoint=env.NAZIR_TEST_ALERT_ENDPOINT;
  const approved=env.NAZIR_TEST_ALERT_APPROVED_ENDPOINT;
  const secret=env.NAZIR_TEST_ALERT_SECRET;
  if(!endpoint || endpoint!==approved || !secret || !/^[!-~]{32,512}$/.test(secret)) throw new Error("TEST_ALERT_CONFIG_INVALID");
  let url:URL;
  try{url=new URL(endpoint);}catch{throw new Error("TEST_ALERT_CONFIG_INVALID");}
  if(url.protocol!=="https:" || url.username || url.password || url.search || url.hash || url.port || url.href!==endpoint) throw new Error("TEST_ALERT_CONFIG_INVALID");
  return {
    async send(message:AlertMessage,key:string,signal:AbortSignal) {
      if(key!=="nazir-alert:"+message.id) throw new Error("TEST_ALERT_KEY_INVALID");
      try {
        const response=await request(url.href,{
          method:"POST",redirect:"error",signal,
          headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret,"Idempotency-Key":key},
          body:JSON.stringify({id:message.id,code:message.code,severity:message.severity,createdAt:message.createdAt}),
        });
        if(!response.ok) throw new Error();
        // A success status alone is not proof that the receiver accepted this intent.
        const data:unknown=await response.json();
        if(!data || typeof data!=="object" || !("acknowledgedId" in data) || data.acknowledgedId!==message.id) throw new Error();
        return {acknowledgedId:message.id};
      }catch{throw new Error("TEST_ALERT_DELIVERY_FAILED");}
    },
  };
}

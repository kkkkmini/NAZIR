import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
const parts=Array.from({length:4},(_,i)=>readFileSync(new URL("../assets/nazir/opportunity/part-"+i,import.meta.url)));
const audio=Buffer.concat(parts);
if(audio.length!==2800320)throw new Error("Incomplete preview");
const dir=new URL("../public/nazir/numbers/",import.meta.url);
mkdirSync(dir,{recursive:true});
writeFileSync(new URL("opportunity.mp3",dir),audio);

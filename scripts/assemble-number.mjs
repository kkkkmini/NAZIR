import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
const parts=Array.from({length:9},(_,i)=>readFileSync(new URL("../assets/nazir/opportunity/part-"+i,import.meta.url)));
const audio=Buffer.concat(parts);
if(audio.length!==9606016)throw new Error("Incomplete musical number");
const dir=new URL("../public/nazir/numbers/",import.meta.url);
mkdirSync(dir,{recursive:true});
writeFileSync(new URL("opportunity.mp3",dir),audio);

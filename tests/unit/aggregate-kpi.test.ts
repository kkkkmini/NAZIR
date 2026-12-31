import {expect,it} from "vitest";
import {advance,channel,valid} from "../../src/shared/kpi";
it("only advances in order once",()=>{
 expect(["visit","visit","order","start","seats","start","order"].reduce(advance,-1)).toBe(3);
 expect(advance(0,"order")).toBe(0);
 expect(advance(2,"seats")).toBe(2);
});
it("drops arbitrary data and raw URLs",()=>{
 expect(channel("?utm_source=friend&utm_campaign=phone&utm_content=date","https://google.com/secret")).toEqual({source:"friend",campaign:"none",creative:"date"});
 expect(channel("","https://fakegoogle.com").source).toBe("unknown");
 expect(valid([0,"none","none","none","none","OTHER"])).toBe(true);
 expect(valid([0,"none","none","none","none","OTHER","text"])).toBe(false);
 expect(valid([0,"person","winter","scene","mobile","visit"])).toBe(false);
});
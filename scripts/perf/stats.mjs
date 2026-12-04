// node stats.mjs file.jsonl... → markdown table: label/profile/state/step: n, median, p75, p95, dbRT(median), reqs(median)
import fs from "node:fs";
const rows = process.argv.slice(2).flatMap((f) => fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
const g = new Map();
for (const r of rows) { const cold = r.name.startsWith("cold:"); const k = [r.label, r.profile, cold ? "cold" : "warm", r.name.replace("cold:", "")].join("|"); (g.get(k) ?? g.set(k, []).get(k)).push(r); }
console.log("| run | profile | state | step | n | median | p75 | p95 | DB RT | req |\n|---|---|---|---|---|---|---|---|---|---|");
for (const [k, v] of g) { const [l, p, s, n] = k.split("|"); const ms = v.map((x) => x.ms);
  console.log(`| ${l} | ${p} | ${s} | ${n} | ${v.length} | ${q(ms, .5)} | ${q(ms, .75)} | ${q(ms, .95)} | ${q(v.map((x) => x.dbRoundTrips), .5)} | ${q(v.map((x) => x.reqs), .5)} |`); }

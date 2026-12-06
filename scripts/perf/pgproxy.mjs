// Latency-injecting PostgreSQL TCP proxy with round-trip counting (local measurement only).
// usage: node pgproxy.mjs <listenPort> <oneWayDelayMs>   control: http://127.0.0.1:<listenPort+1>/stats , /reset , /delay?ms=N
import net from "node:net"; import http from "node:http";
const [lp, d0] = process.argv.slice(2).map(Number); let delay = d0;
let st = { conns: 0, roundTrips: 0, queries: 0 };
const later = (fn) => (delay ? setTimeout(fn, delay) : fn());
net.createServer((c) => {
  st.conns++;
  const s = net.connect(5432, "127.0.0.1"); let started = false; let buf = Buffer.alloc(0);
  c.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (!started) { if (buf.length < 4) break; const n = buf.readInt32BE(0); if (buf.length < n) break; const code = buf.readInt32BE(4); buf = buf.subarray(n); if (code !== 80877103) started = true; continue; }
      if (buf.length < 5) break; const t = String.fromCharCode(buf[0]); const n = buf.readInt32BE(1); if (buf.length < n + 1) break;
      if (t === "S" || t === "Q") st.roundTrips++; if (t === "P" || t === "Q" || t === "B") { if (t !== "B") st.queries++; }
      buf = buf.subarray(n + 1);
    }
    later(() => s.write(d));
  });
  s.on("data", (d) => later(() => c.write(d)));
  const end = () => { c.destroy(); s.destroy(); }; c.on("error", end); s.on("error", end); c.on("close", end); s.on("close", end);
}).listen(lp, "127.0.0.1");
http.createServer((q, r) => { const u = new URL(q.url, "http://x");
  if (u.pathname === "/reset") st = { conns: 0, roundTrips: 0, queries: 0 };
  if (u.pathname === "/delay") delay = Number(u.searchParams.get("ms"));
  r.end(JSON.stringify({ ...st, delay })); }).listen(lp + 1, "127.0.0.1");
console.log("proxy", lp, "delay", delay);

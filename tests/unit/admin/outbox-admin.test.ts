import {describe,it,expect} from "vitest";
import type {SqlExecutor} from "../../../src/server/db/sql";
import {listDeadOutbox,requeueDeadOutbox} from "../../../src/server/admin/outbox-admin";
const id="10000000-0000-4000-8000-000000000001";
describe("F06 outbox admin core",()=>{
 it("preserves previous cycle in audit and does not modify original event",async()=>{
  const calls:{sql:string;params:unknown[]}[]=[];
  const tx:SqlExecutor=async <T>(sql:string,params:unknown[])=>{calls.push({sql,params});return (calls.length===1?[{status:"DEAD",attempt_count:8,last_error:"MIRROR_WRITE_FAILED"}]:[{id}]) as T[];};
  expect(await requeueDeadOutbox(tx,id,id,"재시도")).toEqual({id,status:"PENDING"});
  expect(calls[1].sql).not.toMatch(/payload|aggregate_version/);expect(calls[2].params).toEqual([id,id,8,"MIRROR_WRITE_FAILED","재시도"]);
 });
 it.each(["INVALID_OUTBOX_EVENT",null])("rejects malformed or unknown failure %s",async code=>{
  let n=0;const tx:SqlExecutor=async <T>()=>{n++;return [{status:"DEAD",attempt_count:8,last_error:code}] as T[];};
  await expect(requeueDeadOutbox(tx,id,id,"재시도")).rejects.toThrow();expect(n).toBe(1);
 });
 it("rejects non-DEAD events without mutation",async()=>{
  let n=0;const tx:SqlExecutor=async <T>()=>{n++;return [{status:"PROCESSING",attempt_count:1,last_error:null}] as T[];};
  await expect(requeueDeadOutbox(tx,id,id,"재시도")).rejects.toThrow();expect(n).toBe(1);
 });
 it("lists bounded sanitized metadata",async()=>{
  const tx:SqlExecutor=async <T>(sql:string,params:unknown[])=>{expect(sql).not.toContain("payload");expect(params).toEqual([50]);return [] as T[];};
  await expect(listDeadOutbox(tx,50)).resolves.toEqual([]);await expect(listDeadOutbox(tx,101)).rejects.toThrow();
 });
});

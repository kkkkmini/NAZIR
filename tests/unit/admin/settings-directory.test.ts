import {describe,it,expect} from "vitest";
import {listSettingsDirectory} from "../../../src/server/admin/settings-directory";
import type {SqlExecutor} from "../../../src/server/db/sql";
describe("settings directory",()=>{
 it("uses role-gated email projection without credentials",async()=>{
  const tx:SqlExecutor=async<T>(sql:string,args:unknown[])=>{expect(sql).toContain("CASE WHEN $1::boolean OR id=$2::uuid THEN email ELSE NULL END");expect(sql).not.toMatch(/password|mfa_secret|token_hash/);expect(sql).toContain("email NOT LIKE");expect(args).toEqual([false,"staff-id"]);return [] as T[];};
  await listSettingsDirectory(tx,{id:"staff-id",role:"STAFF"});
 });
 it("includes email for authorized super administrator",async()=>{
  const tx:SqlExecutor=async<T>(_sql:string,args:unknown[])=>{expect(args).toEqual([true,"super-id"]);return [] as T[];};
  await listSettingsDirectory(tx,{id:"super-id",role:"SUPER_ADMIN"});
 });
});

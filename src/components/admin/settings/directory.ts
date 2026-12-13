"use client";
import {adminClient} from "../api/client";
import {useAsync} from "../ui/hooks";
export interface DirectoryAdmin {
  id:string;name:string;email:string|null;role:"STAFF"|"SUPER_ADMIN";active:boolean;lastLoginAt:string|null;
}
export function useSettingsDirectory(enabled=true){
  return useAsync(signal=>enabled?adminClient().request<{items:DirectoryAdmin[]}>("/admin/settings-directory",{signal}):Promise.resolve(null),[enabled]);
}

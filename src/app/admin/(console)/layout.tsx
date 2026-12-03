import { AdminConsole } from "@/components/admin/shell/admin-shell";

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return <AdminConsole>{children}</AdminConsole>;
}

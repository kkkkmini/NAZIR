import { AdminConsole } from "@/components/admin/shell/admin-shell";
import { RequestTime } from "@/components/admin/shell/request-time";

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AdminConsole>{children}</AdminConsole>
      <RequestTime />
    </>
  );
}

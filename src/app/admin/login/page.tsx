import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/components/admin/auth/login-form";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "로그인" };

export default function AdminLoginPage() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <LoginForm />
    </Suspense>
  );
}

"use client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, type ComponentProps } from "react";
import { useAdminPath } from "../api/context";

/** next/link와 같지만 "/admin/…" 경로를 현재 환경(실서버 콘솔·데모)의 접두사로 바꾼다. */
export default function AdminLink({ href, ...rest }: Omit<ComponentProps<typeof NextLink>, "href"> & { href: string }) {
  const map = useAdminPath();
  return <NextLink href={map(href)} {...rest} />;
}

/** router.push/replace에 같은 경로 변환을 적용한다. */
export function useAdminRouter() {
  const router = useRouter();
  const map = useAdminPath();
  return useMemo(
    () => ({
      push: (href: string) => router.push(map(href)),
      replace: (href: string) => router.replace(map(href)),
    }),
    [router, map],
  );
}

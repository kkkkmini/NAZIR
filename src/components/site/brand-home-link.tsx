import Image from "next/image";
import Link from "next/link";

export function BrandHomeLink({ tone = "light" }: { tone?: "light" | "dark" }) {
  return (
    <Link href="/" aria-label="NAZIR 홈" className="inline-flex min-h-11 shrink-0 items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4">
      <Image src="/nazir/brand/symbol-brown.webp" alt="" width={192} height={199} loading="eager"
        className={`h-auto w-8 brightness-0 ${tone === "dark" ? "invert" : ""}`} />
    </Link>
  );
}

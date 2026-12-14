import Image from "next/image";
import Link from "next/link";

const marks = {
  light: { src: "/nazir/brand/title-light.webp", width: 440, height: 219, size: "w-18 sm:w-20" },
  dark: { src: "/nazir/brand/symbol-gold.webp", width: 192, height: 199, size: "w-8" },
  compact: { src: "/nazir/brand/symbol-brown.webp", width: 192, height: 199, size: "w-7 sm:w-8" },
};

export function BrandHomeLink({ variant = "light" }: { variant?: keyof typeof marks }) {
  const { src, width, height, size } = marks[variant];
  return (
    <Link href="/" aria-label="NAZIR 홈" className="inline-flex min-h-11 shrink-0 items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4">
      <Image src={src} alt="" width={width} height={height} loading="eager" className={`h-auto ${size}`} />
    </Link>
  );
}

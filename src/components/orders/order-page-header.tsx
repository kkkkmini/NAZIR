import Link from "next/link";
import { RefreshOrderView } from "./refresh-order-view";

/** A deterministic local back destination is safe even when an order is opened directly. */
export function OrderPageHeader({ title, backHref, refresh = false }: { title: string; backHref: string; refresh?: boolean }) {
  return <header className="border-b border-rule bg-paper text-char">
    <div className="mx-auto grid h-14 w-full max-w-[45rem] grid-cols-[44px_minmax(0,1fr)_44px] items-center px-3 sm:px-5">
      <Link href={backHref} aria-label="뒤로 가기" data-action="orders-back" className="grid size-11 place-items-center rounded-sm hover:bg-wash focus-visible:outline-2">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-6"><path d="m15 5-7 7 7 7" strokeLinecap="round" strokeLinejoin="round"/></svg>
      </Link>
      <h1 className="truncate text-center text-[1.0625rem] font-bold tracking-tight sm:text-lg">{title}</h1>
      {refresh ? <RefreshOrderView icon/> : <span/>}
    </div>
  </header>;
}

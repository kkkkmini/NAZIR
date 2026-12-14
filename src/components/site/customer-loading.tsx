import { SiteHeader } from "./site-header";

/** A quiet loading state, never used for errors or confirmed financial status. */
export function CustomerLoading({label="정보를 불러오는 중", compact=false}:{label?:string;compact?:boolean}) {
  return <div role="status" aria-live="polite" aria-busy="true" className={`flex w-full flex-col items-center justify-center gap-3 ${compact?"min-h-20 py-4":"min-h-[18rem] py-12 sm:min-h-[22rem]"}`} data-customer-loading>
    <span aria-hidden="true" className="size-6 rounded-full border-2 border-rule border-t-char motion-safe:animate-spin"/>
    <span className="sr-only">{label}</span>
  </div>;
}

/** When a whole route suspends, retain the light site shell rather than exposing the dark root. */
export function CustomerLoadingPage({label}:{label?:string}) {
  return <div className="theme-a flex min-h-dvh flex-1 flex-col"><SiteHeader tone="light"/><main className="mx-auto flex w-full max-w-5xl flex-1 items-start justify-center px-5 py-8 sm:px-8 md:py-12"><CustomerLoading label={label}/></main></div>;
}

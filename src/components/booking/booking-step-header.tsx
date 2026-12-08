import Link from "next/link";

const STEPS = ["회차 선택", "좌석 선택", "본인인증", "결제"] as const;

/**
 * 예매 단계 헤더 (IA 4.3): 현재 단계, 작품명, 예매 나가기. 사이트 메뉴는 두지 않는다.
 * A안(화이트 미니멀) 하나만 쓴다. tone prop은 기존 호출 호환용(값은 "light"만).
 */
export function BookingStepHeader({ current, showTitle, manualTransfer=false }: { current: number; showTitle: string; tone?: "light";manualTransfer?:boolean }) {
  return <LightStepHeader current={current} showTitle={showTitle} manualTransfer={manualTransfer} />;
}

function LightStepHeader({ current, showTitle,manualTransfer }: { current: number; showTitle: string;manualTransfer:boolean }) {
  const steps=manualTransfer?["회차 선택","좌석 선택","카카오 인증","예매 및 입금"]:STEPS;
  return (
    <header className="sticky top-0 z-30 border-b border-rule bg-paper">
      <div className="mx-auto flex h-14 max-w-[77.5rem] items-center justify-between gap-6 px-5 sm:px-8 md:h-16">
        <div className="flex min-w-0 items-center gap-3.5">
          <Link href="/" className="text-base font-extrabold tracking-[0.3em] text-char md:text-lg" aria-label="NAZIR 홈">
            NAZIR
          </Link>
          {/* 좁은 화면(<400px)에서는 본문에 공연명이 다시 나오므로 헤더의 공연명을 생략한다(잘린 "뮤…" 방지). */}
          <span className="hidden h-3.5 w-px bg-rule min-[400px]:block" aria-hidden />
          <span className="hidden truncate text-sm font-medium text-char-2 min-[400px]:inline md:text-[0.9375rem]">뮤지컬 {showTitle}</span>
        </div>
        <div className="flex shrink-0 items-center gap-5 md:gap-10">
          {/* 모바일: 현재 단계만 */}
          <p className="text-[0.8125rem] text-char-3 md:hidden" aria-hidden>
            <span className="font-semibold text-char">{steps[current - 1]}</span> {current}/{steps.length}
          </p>
          <ol className="hidden items-center gap-1 text-sm md:flex" aria-label="예매 단계">
            {steps.map((s, i) => {
              const n = i + 1;
              const on = n === current;
              return (
                <li key={s} aria-current={on ? "step" : undefined} className="flex items-center gap-1">
                  <span className={"flex items-baseline gap-1.5 px-1 " + (on ? "font-semibold text-char" : "text-char-3/80")}>
                    <span className="text-xs tabular-nums">{String(n).padStart(2, "0")}</span>
                    {s}
                  </span>
                  {n < steps.length && (
                    <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5 text-rule" fill="none" stroke="currentColor" strokeWidth={2}>
                      <path d="m9 6 6 6-6 6" />
                    </svg>
                  )}
                </li>
              );
            })}
          </ol>
          <Link href="/" className="text-[0.8125rem] text-char-3 hover:text-char md:text-sm">
            예매 나가기
          </Link>
        </div>
      </div>
    </header>
  );
}

"use client";

export function ScheduleLink() {
  return (
    <a href="#schedule" className="text-sm font-semibold text-char underline underline-offset-4" onClick={() => {
      const schedule = document.getElementById("schedule");
      if (schedule instanceof HTMLDetailsElement) schedule.open = true;
    }}>
      회차 보기
    </a>
  );
}

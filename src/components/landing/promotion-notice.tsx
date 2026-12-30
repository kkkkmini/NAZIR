"use client";
import { useEffect, useRef, useState } from "react";

const discounts = [
 ["다인 할인","4매 이상 예매","결제 단계에서 자동 적용"],
 ["경기도 외 지역권 할인","경기도 외 거주·근무자","거주지 또는 근무지가 기재된 신분증, 명함, 사원증 등"],
 ["대학생 할인","국내외 대학 재학생·휴학생","학생증, 재학증명서 또는 휴학증명서"],
 ["한동대 졸업생 할인","한동대학교 졸업생","히즈넷 학적변동내용 캡처 또는 졸업장 사진"],
 ["유스 할인","2002~2019년 출생자","출생연도가 명시된 신분증 또는 학생증, 청소년증, 재학증명서, 주민등록증, 건강보험증 등"],
 ["장애인 할인","장애인 할인 대상자","본인의 실물 복지카드"],
 ["경로 할인","만 65세 이상","출생연도가 명시된 신분증"],
 ["이름 할인","이름에 ‘나’가 포함된 분","본인의 신분증"],
 ["협력 교회 할인","지정 협력 교회 교인","큰나무교회, 홍은교회, 포항 보배로운예수교회, 포항 주님의 교회, 대구 동도교회, 광주 생명수교회. 해당 교회 주보 지참"],
 ["나지르 가족 할인","나지르 팀원의 가족","결제 시 해당 팀원 성명 입력"]
];
const key = "nazir-promotion-hidden-v1";
const today = () => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
export function PromotionNotice() {
 const dialog = useRef<HTMLDialogElement>(null);
 const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
 const heading = useRef<HTMLHeadingElement>(null);
 function show() { if (!dialog.current?.open) { dialog.current?.showModal(); heading.current?.focus({preventScroll:true}); } }
 const [expanded,setExpanded] = useState(false);
 const [hide,setHide] = useState(false);
 function open() { if(timer.current !== null) clearTimeout(timer.current); setExpanded(false); setHide(false); show(); }
 function close() { if(hide) { try { localStorage.setItem(key,today()); } catch {} } dialog.current?.close(); }
 useEffect(() => { let suppressed=false; try { suppressed=localStorage.getItem(key)===today(); } catch {} if(!suppressed) timer.current=setTimeout(show,5000); return ()=>{if(timer.current !== null) clearTimeout(timer.current);}; },[]);
 return <>
 <button type="button" onClick={open} className="w-fit text-xs font-medium text-char-2 underline underline-offset-4">할인 혜택 보기</button>
 <dialog ref={dialog} aria-labelledby="promotion-title" onCancel={e=>{e.preventDefault();close();}} className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-[340px] max-h-[80dvh] overflow-y-auto rounded-xl bg-white p-4 text-[#222] shadow-xl backdrop:bg-black/55">
 <div className="flex items-center justify-between"><h2 ref={heading} tabIndex={-1} id="promotion-title" className="text-sm font-semibold outline-none">예매 할인 안내</h2><button type="button" aria-label="닫기" onClick={close} className="min-h-8 min-w-8 text-xl text-neutral-500">×</button></div>
 <div className="my-4 flex items-center justify-around text-center"><div><p className="text-xs text-neutral-500">일반 예매</p><p className="mt-1 text-lg font-semibold text-neutral-500">40,000원</p></div><span aria-hidden className="text-neutral-400">→</span><div><p className="text-xs font-medium">할인 예매</p><p className="mt-1 text-2xl font-bold">25,000원</p></div></div>
 <p className="mb-3 text-center text-xs text-neutral-600">4매 이상 또는 할인 대상에 해당하는 경우</p>
 <button type="button" aria-expanded={expanded} aria-controls="promotion-details" onClick={()=>setExpanded(!expanded)} className="flex w-full items-center justify-between border-t border-neutral-200 py-3 text-sm font-medium">할인 혜택 자세히 보기<span aria-hidden>{expanded?"⌃":"⌄"}</span></button>
 {expanded && <div id="promotion-details" className="max-h-[35dvh] overflow-y-auto text-xs"><div className="grid grid-cols-[43%_1fr] bg-neutral-100 p-2 text-neutral-600"><span>할인명</span><span>적용 대상</span></div>{discounts.map(([name,target,proof])=><details key={name} className="border-b border-neutral-200"><summary className="grid cursor-pointer grid-cols-[43%_1fr_auto] gap-1 py-3"><strong>{name}</strong><span>{target}</span><span aria-hidden>⌄</span></summary><p className="bg-neutral-50 p-2 leading-relaxed">{proof}</p></details>)}<p className="py-3 leading-relaxed text-neutral-600">모든 할인가 1인당 25,000원. 다인 할인 외 본인 및 동반 2인까지 (최대 3매). 증빙이 필요한 할인은 티켓 수령 시 확인. 중복 할인 불가.</p></div>}
 <button type="button" onClick={close} className="w-full rounded-md bg-[#252525] py-3 text-sm font-medium text-white">확인</button>
 <label className="mt-3 flex items-center justify-center gap-2 text-xs text-neutral-500"><input type="checkbox" checked={hide} onChange={e=>setHide(e.target.checked)}/>오늘 하루 보지 않기</label>
 </dialog></>;
}

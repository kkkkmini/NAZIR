"use client";
import { useState } from "react";

export function VenueLinks({ address, name }: { address: string; name: string }) {
  const [message, setMessage] = useState("");
  const query = encodeURIComponent(name);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setMessage("주소를 복사했어요.");
    } catch {
      setMessage("위 주소를 길게 눌러 복사해 주세요.");
    }
  }
  return <>
    <div className="mt-3 flex flex-wrap gap-x-5 text-sm font-semibold [&>*]:py-3">
      <button onClick={copy}>주소 복사</button>
      <a href={"https://map.naver.com/p/search/"+query} target="_blank" rel="noopener noreferrer">네이버 지도 ↗</a>
      <a href={"https://map.kakao.com/link/search/"+query} target="_blank" rel="noopener noreferrer">카카오맵 ↗</a>
    </div>
    <p role="status" className="text-sm">{message}</p>
  </>;
}
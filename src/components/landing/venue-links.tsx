"use client";
import { useState } from "react";
import { luminaArtHall, venueParking, venueTransit, mapLinksForVenue } from "@/content/venue";

export function VenueDirections() {
  const address = luminaArtHall.address;
  if (!address) return null;
  return (
    <section id="directions" aria-labelledby="directions-title" className="mb-7 scroll-mt-20">
      <h3 id="directions-title" className="text-xl font-bold">찾아오시는 길</h3>
      <iframe
        title="루미나아트홀 위치 카카오맵"
        src="/nazir/venue-map.html"
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        loading="lazy"
        referrerPolicy="no-referrer"
        className="mt-4 block h-64 w-full rounded-md border border-rule bg-wash sm:h-80"
      />
      <div className="mt-4">
        <p className="text-lg font-bold">{luminaArtHall.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-char-2">{address}</p>
        <VenueLinks name={luminaArtHall.name} address={address}/>
      </div>
      <dl className="mt-5 border-t border-rule text-sm leading-relaxed">
        <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 py-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
          <dt className="font-semibold">대중교통</dt>
          <dd className="text-char-2">{venueTransit} (도보 약 5분)</dd>
        </div>
        <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 border-t border-rule py-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
          <dt className="font-semibold">주차 안내</dt>
          <dd className="text-char-2">{venueParking.split("주차 공간")[0]}<strong className="font-semibold text-char">주차 공간{venueParking.split("주차 공간")[1]}</strong></dd>
        </div>
      </dl>
    </section>
  );
}

export function VenueLinks({ address, name }: { address: string; name: string }) {
  const [message, setMessage] = useState("");
  const links = mapLinksForVenue(name);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setMessage("주소를 복사했어요.");
    } catch {
      setMessage("위 주소를 길게 눌러 복사해 주세요.");
    }
  }
  return <>
    <div className="mt-3 flex flex-wrap gap-2 text-sm font-semibold [&>*]:min-h-11 [&>*]:rounded-md [&>*]:border [&>*]:border-rule [&>*]:px-3 [&>*]:py-2">
      <button onClick={copy}>주소 복사</button>
      <a className="nz-map-link" href={links.naver} target="_blank" rel="noopener noreferrer">
        <MapIcon domain="map.naver.com" />네이버 지도 ↗</a>
      <a className="nz-map-link" href={links.kakao} target="_blank" rel="noopener noreferrer">
        <MapIcon domain="map.kakao.com" />카카오맵 ↗</a>
    </div>
    <p role="status" className="mt-1 text-sm empty:hidden">{message}</p>
  </>;
}
function MapIcon({domain}:{domain:string}) {
  const [failed,setFailed]=useState(false);
  const naver=domain==="map.naver.com";
  if (!failed) return (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt="" width={20} height={20} referrerPolicy="no-referrer" loading="lazy"
      src={naver ? "https://play-lh.googleusercontent.com/URf_NsdR_zz2jAQFWHQf2ArOPdAa7n0Exolkm0h4ydFvmUMxG4puOam19EahHIge16Ojl0_jNRnoH1LRVad_SQ=w240-h480" : "https://play-lh.googleusercontent.com/X_lsQWulxVVAZlmOHW3NiffVwXh7yNVUQrAMv_mk1k6IBN5lYynxKGH4urz-DeOHQQnOlEID9NJg0fBCP7uqww=w240-h480"} onError={()=>setFailed(true)}/>
  );
  if (naver) return <svg aria-hidden width="20" height="20" viewBox="0 0 24 24">
    <rect width="24" height="24" rx="5" fill="#f3f6fb"/>
    <path fill="#278aff" d="M2 18h20v3H2z"/>
    <path fill="#03c75a" d="M12 21S4 15 4 10a8 8 0 1 1 16 0c0 5-8 11-8 11Z"/>
    <path fill="white" d="M8.4 6.5H11l2.3 3.5V6.5h2.4v7h-2.5L10.8 10v3.5H8.4Z"/>
  </svg>;
  return <svg aria-hidden width="20" height="20" viewBox="0 0 24 24">
    <rect width="24" height="24" rx="5" fill="#fee500"/>
    <path fill="#2275ec" fillRule="evenodd" d="M12 21S5 14 5 10a7 7 0 1 1 14 0c0 4-7 11-7 11ZM9 10a3 3 0 1 0 6 0 3 3 0 0 0-6 0"/>
  </svg>;
}

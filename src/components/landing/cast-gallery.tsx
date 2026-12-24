"use client";

import Image from "next/image";
import { useRef, useState } from "react";

interface CastProfile {
  id: string;
  role: string;
  name: string;
  portrait?: string;
  description?: string;
}

export function CastGallery({ profiles }: { profiles: CastProfile[] }) {
  const [current, select] = useState(0);
  const start = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const active = profiles[current];
  if (!active) return null;

  function advance(delta: number) {
    select(index => (index + delta + profiles.length) % profiles.length);
  }

  return (
    <div className="nz-program-cast" role="group" aria-label="주연 배역"
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        advance(event.key === "ArrowRight" ? 1 : -1);
      }}>
      <div className="nz-cast-feature">
        <div className="nz-program-art" aria-hidden="true"
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            start.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { start.current = null; }}
          onLostPointerCapture={() => { start.current = null; }}
          onPointerUp={event => {
            const origin = start.current;
            if (!origin || origin.pointerId !== event.pointerId) return;
            start.current = null;
            const dx = event.clientX - origin.x;
            const dy = event.clientY - origin.y;
            if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.2) {
              advance(dx < 0 ? 1 : -1);
            }
          }}>
          {active.portrait ? (
            <Image key={active.id} src={active.portrait} alt="" fill draggable={false}
              sizes="(max-width: 640px) 78vw, 340px" />
          ) : (
            <span className="nazir-hero-copy">{active.role}</span>
          )}
        </div>
        <div className="nz-program-bio" aria-live="polite" aria-atomic="true">
          <div key={active.id}>
            <h3 className="nazir-hero-copy">{active.role}</h3>
            <p>{active.name}</p>
            <p>{active.description}</p>
          </div>
        </div>
      </div>
      <div className="nz-cast-selector">
        {profiles.map((profile, index) => (
          <button key={profile.id} type="button" aria-pressed={index === current}
            onClick={() => select(index)}>
            {profile.role}
          </button>
        ))}
      </div>
    </div>
  );
}

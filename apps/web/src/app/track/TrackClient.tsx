"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import LiveTracking from "../../components/LiveTracking";
import PublicTracking from "../../components/PublicTracking";
import { PageFrame } from "../components";

export default function TrackClient({ initialCode }: { initialCode: string }) {
  const [number, setNumber] = useState(initialCode);
  const [trackingCode, setTrackingCode] = useState(initialCode.toUpperCase());
  const [message, setMessage] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!number.trim()) {
      setMessage("Enter a tracking number to continue.");
      setTrackingCode("");
      return;
    }
    setMessage("");
    setTrackingCode(number.trim().toUpperCase());
  }

  return (
    <PageFrame>
      <main>
        <section className="page-hero"><div className="container page-hero-inner"><span className="eyebrow">Shipment tracking</span><h1>See every step clearly.</h1><p>Enter a COURIER tracking number to open shipment progress.</p></div></section>
        <section className="section"><div className="container">
          <div className="status-panel">
            <form className="tracking-form" onSubmit={handleSubmit} style={{ gridTemplateColumns: "1fr 170px", maxWidth: 760 }}>
              <input value={number} onChange={(e) => { setNumber(e.target.value); setTrackingCode(""); setMessage(""); }} aria-label="Tracking number" placeholder="e.g. CR-123456" />
              <button className="button" type="submit">Track Shipment</button>
              <span className="tracking-status" role="status" aria-live="polite">{message || "Enter a tracking number to see the latest delivery status."}</span>
            </form>
            {trackingCode && (
              <>
                <PublicTracking key={trackingCode} trackingCode={trackingCode} />
                <p className="tracking-auth-link">
                  <Link href="/auth">Sign in or create an account</Link> for live rider location, route ETA and full shipment details.
                </p>
                <LiveTracking trackingCode={trackingCode} />
              </>
            )}
          </div>
        </div></section>
      </main>
    </PageFrame>
  );
}
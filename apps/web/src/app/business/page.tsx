"use client";

import { FormEvent, useState } from "react";
import { PageFrame } from "../components";

export default function BusinessPage() {
  const [message, setMessage] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!data.get("company") || !data.get("email")) { setMessage("Enter your company name and work email."); return; }
    setMessage("Your onboarding enquiry is ready for backend submission. No request was sent.");
  }
  return (
    <PageFrame>
      <main>
        <section className="page-hero"><div className="container page-hero-inner"><span className="eyebrow">Business solutions</span><h1>Delivery that works for your business.</h1><p>Coordinate orders, arrange pickups and give customers a clearer delivery experience.</p></div></section>
        <section className="section"><div className="container split-section"><div className="split-copy"><span className="eyebrow">Built for operations</span><h2>Manage the entire order journey.</h2><p>COURIER business services are designed around practical workflows for senders and customer-facing teams.</p></div><div className="split-visual"><div className="split-visual-inner"><div className="network-map" /></div></div></div></section>
        <section className="section section-soft"><div className="container"><div className="service-grid"><article className="service-card"><h3>Send customer orders</h3><p>Create and coordinate individual or grouped deliveries.</p></article><article className="service-card"><h3>Arrange pickups</h3><p>Bring pickup coordination into a consistent operational flow.</p></article><article className="service-card"><h3>Track deliveries</h3><p>Keep shipment progress visible when tracking integrations are connected.</p></article></div></div></section>
        <section className="section"><div className="container"><div className="status-panel" style={{ maxWidth:760 }}><h2 style={{ color:"var(--navy)", marginTop:0 }}>Request business onboarding</h2><form className="form-grid" onSubmit={submit}><div className="field"><label htmlFor="company">Company name</label><input id="company" name="company" required /></div><div className="field"><label htmlFor="email">Work email</label><input id="email" name="email" type="email" required /></div><div className="field field-full"><label htmlFor="volume">Estimated monthly volume</label><select id="volume" name="volume"><option>Under 100 shipments</option><option>100–500 shipments</option><option>500+ shipments</option></select></div><button className="button" type="submit">Request Onboarding</button><p className="form-message" role="status" aria-live="polite">{message}</p></form></div></div></section>
      </main>
    </PageFrame>
  );
}

"use client";

import { FormEvent, useState } from "react";
import { PageFrame } from "../components";

export default function RidersPage() {
  const [message, setMessage] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!data.get("name") || !data.get("phone")) { setMessage("Complete your name and phone number."); return; }
    setMessage("The rider application is ready for backend integration. No application was submitted.");
  }
  return (
    <PageFrame>
      <main>
        <section className="page-hero"><div className="container page-hero-inner"><span className="eyebrow">COURIER RIDERS</span><h1>Build your route with COURIER.</h1><p>Join a professional delivery network and help move people, parcels and businesses forward.</p></div></section>
        <section className="section"><div className="container split-section">
          <div className="split-copy"><span className="eyebrow">Rider network</span><h2>Move with purpose.</h2><p>COURIER RIDERS will support professional delivery work with clear opportunities, local operations and connected technology.</p><div className="card-grid" style={{ gridTemplateColumns:"1fr", marginTop:26 }}><article className="feature-card"><h3>Typical requirements</h3><p>A suitable vehicle or bike, valid identification and the ability to complete local deliveries safely.</p></article><article className="feature-card"><h3>Application status</h3><p>Recruitment availability and requirements depend on operating coverage.</p></article></div></div>
          <div><div className="status-panel"><h2 style={{ color:"var(--navy)", marginTop:0 }}>Rider interest form</h2><form className="form-grid" onSubmit={submit}><div className="field"><label htmlFor="name">Full name</label><input id="name" name="name" required /></div><div className="field"><label htmlFor="phone">Phone number</label><input id="phone" name="phone" required /></div><div className="field field-full"><label htmlFor="location">Service area</label><input id="location" name="location" /></div><button className="button" type="submit">Register Interest</button><p className="form-message" role="status" aria-live="polite">{message}</p></form></div></div>
        </div></section>
      </main>
    </PageFrame>
  );
}

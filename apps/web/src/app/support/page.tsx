"use client";

import { FormEvent, useState } from "react";
import { PageFrame } from "../components";

export default function SupportPage() {
  const [message, setMessage] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!data.get("name") || !data.get("email") || !data.get("message")) {
      setMessage("Complete your name, email and message.");
      return;
    }
    setMessage("Your support form is ready for backend submission. No message was sent.");
  }
  return (
    <PageFrame>
      <main>
        <section className="page-hero"><div className="container page-hero-inner"><span className="eyebrow">Support</span><h1>How can we help?</h1><p>Find answers or share a request with the COURIER team.</p></div></section>
        <section className="section"><div className="container split-section">
          <div><span className="eyebrow">Send a request</span><h2 style={{ color: "var(--navy)", marginBottom: 24 }}>Contact COURIER</h2><form className="form-grid" onSubmit={submit}>
            <div className="field"><label htmlFor="name">Name</label><input id="name" name="name" required /></div>
            <div className="field"><label htmlFor="email">Email</label><input id="email" name="email" type="email" required /></div>
            <div className="field field-full"><label htmlFor="topic">Topic</label><select id="topic" name="topic"><option>Shipment support</option><option>Business solutions</option><option>Rider enquiries</option><option>General enquiry</option></select></div>
            <div className="field field-full"><label htmlFor="message">Message</label><textarea id="message" name="message" required /></div>
            <button className="button" type="submit">Submit Request</button><p className="form-message" role="status" aria-live="polite">{message}</p>
          </form></div>
          <div id="faq"><span className="eyebrow">Frequently asked questions</span><h2 style={{ color:"var(--navy)", fontSize:38, letterSpacing:"-.05em" }}>Quick answers</h2>
            <details className="faq-item"><summary>How do I track a shipment?</summary><p>Use the tracking page and enter the tracking number supplied for your shipment.</p></details>
            <details className="faq-item"><summary>Which services are available?</summary><p>Availability varies by location and shipment type. The services page identifies planned and integration-dependent options.</p></details>
            <details className="faq-item"><summary>How can my business use COURIER?</summary><p>Visit the business solutions page to review supported shipment workflows.</p></details>
          </div>
        </div></section>
      </main>
    </PageFrame>
  );
}

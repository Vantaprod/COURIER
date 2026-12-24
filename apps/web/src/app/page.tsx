"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { Footer, Header } from "./components";

export default function Home() {
  const router = useRouter();
  const [trackingNumber, setTrackingNumber] = useState("");
  const [trackingMessage, setTrackingMessage] = useState("");

  function handleTrack(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trackingNumber.trim()) {
      setTrackingMessage("Enter a tracking number to continue.");
      return;
    }
    router.push(`/track?number=${encodeURIComponent(trackingNumber.trim())}`);
  }

  return (
    <>
      <Header />
      <main>
        <section className="hero" id="home">
          <div className="container hero-inner">
            <div className="hero-copy">
              <span className="eyebrow">Logistics technology</span>
              <h1>Deliver Faster.<br />Further.</h1>
              <p className="hero-lead">Reliable logistics and delivery for individuals and businesses.</p>
              <div className="hero-actions">
                <Link className="button" href="/track">Track Your Package</Link>
                <Link className="button button-outline" href="/services">Explore Services</Link>
              </div>
            </div>
          </div>
          <div className="hero-visual" aria-label="COURIER delivery van">
            <Image src="/courier-van.svg" alt="A white COURIER delivery van in a modern city" fill unoptimized sizes="61vw" style={{ objectFit: "contain", objectPosition: "right bottom" }} />
          </div>
        </section>

        <div className="container tracking-strip" id="tracking">
          <div className="tracking-inner">
            <div>
              <h2>Track a shipment</h2>
              <p>Enter your tracking number.</p>
            </div>
            <form className="tracking-form" onSubmit={handleTrack}>
              <input
                aria-label="Tracking number"
                placeholder="e.g. CR-123456"
                value={trackingNumber}
                onChange={(event) => { setTrackingNumber(event.target.value); setTrackingMessage(""); }}
              />
              <button className="button" type="submit">Track Package</button>
              <span className="tracking-status" role="status" aria-live="polite">{trackingMessage}</span>
            </form>
          </div>
        </div>

        <section className="section" id="services">
          <div className="container">
            <div className="section-heading">
              <div><span className="eyebrow">Our services</span><h2>Built to move<br />what matters.</h2></div>
              <p>Flexible delivery services for personal shipments, growing businesses and professional riders.</p>
            </div>
            <div className="service-grid">
              <article className="service-card">
                <div className="icon-box">01</div>
                <h3>Express delivery</h3>
                <p>Fast dispatch for time-sensitive parcels, with clear delivery updates.</p>
                <Link className="text-link" href="/services">Explore service →</Link>
              </article>
              <article className="service-card">
                <div className="icon-box">02</div>
                <h3>Business logistics</h3>
                <p>Shipment coordination designed to support stores, teams and multi-location operations.</p>
                <Link className="text-link" href="/business">For businesses →</Link>
              </article>
              <article className="service-card">
                <div className="icon-box">03</div>
                <h3>COURIER RIDERS</h3>
                <p>Join a professional delivery network built around movement and reliability.</p>
                <Link className="text-link" href="/riders">Become a rider →</Link>
              </article>
            </div>
          </div>
        </section>

        <section className="section section-soft">
          <div className="container split-section">
            <div className="split-copy">
              <span className="eyebrow">How COURIER works</span>
              <h2>One clear path.<br />Every delivery.</h2>
              <p>COURIER brings pickup, movement and destination updates into one straightforward experience.</p>
              <div className="process-grid" style={{ gridTemplateColumns: "1fr", marginTop: 24 }}>
                <article><span className="step-num">01</span><h3>Book or connect</h3><p>Share your shipment and delivery requirements.</p></article>
                <article><span className="step-num">02</span><h3>Move with confidence</h3><p>Your shipment follows a clear route through the network.</p></article>
                <article><span className="step-num">03</span><h3>Track to arrival</h3><p>Keep pickup and delivery information in view.</p></article>
              </div>
            </div>
            <div className="split-visual"><div className="split-visual-inner"><div className="network-map" aria-label="COURIER network illustration" /></div></div>
          </div>
        </section>

        <section className="section">
          <div className="container">
            <div className="section-heading">
              <div><span className="eyebrow">Why COURIER</span><h2>Designed around<br />the destination.</h2></div>
              <p>Technology, service and a connected rider network work together to make every journey easier to follow.</p>
            </div>
            <div className="card-grid">
              <article className="feature-card"><div className="icon-box">A</div><h3>Clear communication</h3><p>Keep customers informed with a consistent, trackable experience.</p></article>
              <article className="feature-card"><div className="icon-box">B</div><h3>Flexible operations</h3><p>Choose the service shape that fits personal, merchant or business needs.</p></article>
              <article className="feature-card"><div className="icon-box">C</div><h3>Connected network</h3><p>Built for closer coordination between dispatch, riders and destinations.</p></article>
            </div>
          </div>
        </section>

        <section className="section section-soft">
          <div className="container audience-grid">
            <article className="audience-card">
              <span className="eyebrow" style={{ color: "var(--blue)" }}>For businesses</span>
              <h2>Make delivery part of your growth.</h2>
              <p>Send customer orders, coordinate pickups and manage multiple shipments from one partner.</p>
              <Link className="button" href="/business">Explore Business Solutions</Link>
            </article>
            <article className="audience-card rider">
              <span className="eyebrow" style={{ color: "var(--orange)" }}>COURIER RIDERS</span>
              <h2>Your next route starts here.</h2>
              <p>Discover rider opportunities and join a professional delivery network.</p>
              <Link className="button" href="/riders">Become a Rider</Link>
            </article>
          </div>
        </section>

        <section className="section">
          <div className="container">
            <div className="coverage">
              <div><span className="eyebrow">Coverage</span><h2 style={{ color: "var(--navy)", margin: "8px 0 16px", fontSize: "50px", letterSpacing: "-.05em" }}>Service availability</h2><p style={{ color: "var(--muted)", lineHeight: 1.7 }}>Availability can vary by location and shipment type. Confirm coverage for your pickup and destination before booking.</p></div>
              <div className="coverage-list">
                <div className="coverage-item"><strong>Lagos pilot coverage</strong><span>Victoria Island · Ikoyi · Lekki Phase 1 · Ikeja</span></div>
                <div className="coverage-item"><strong>Local dispatch</strong><span>Pilot operations</span></div>
                <div className="coverage-item"><strong>Intercity delivery</strong><span>Planned</span></div>
              </div>
            </div>
          </div>
        </section>

        <section className="section" style={{ paddingTop: 0 }}>
          <div className="container cta-band">
            <h2>Ready to move forward?</h2>
            <p>Choose the COURIER experience that fits your shipment or business.</p>
            <Link className="button" href="/track">Track a Shipment</Link>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}

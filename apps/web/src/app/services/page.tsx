import Link from "next/link";
import { PageFrame } from "../components";

export default function ServicesPage() {
  const services = [
    ["Express delivery", "Time-sensitive dispatch for parcels that need priority handling.", "Available by location"],
    ["Same-day delivery", "Fast local delivery when the operating network supports the route.", "Availability varies"],
    ["Scheduled delivery", "Plan pickup and delivery windows around your preferred schedule.", "Planned"],
    ["Business deliveries", "Coordinate regular or multi-stop orders for your team.", "By integration"],
    ["Merchant fulfilment", "Prepare and dispatch customer orders from a merchant workflow.", "Planned"],
    ["Bulk shipments", "Organise larger or grouped shipments through a business onboarding flow.", "Planned"],
  ];
  return (
    <PageFrame>
      <main>
        <section className="page-hero"><div className="container page-hero-inner"><span className="eyebrow">COURIER services</span><h1>Delivery options for every move.</h1><p>Explore personal, merchant and business delivery services. Lagos pilot coverage: Victoria Island, Ikoyi, Lekki Phase 1 and Ikeja.</p></div></section>
        <section className="section"><div className="container service-grid">{services.map(([title, text, status], i) => (<article className="service-card" key={title}><div className="icon-box">0{i + 1}</div><h3>{title}</h3><p>{text}</p><span className="status-badge" style={{ display: "inline-block", marginTop: 20 }}>{status}</span></article>))}</div></section>
        <section className="section section-soft"><div className="container cta-band"><h2>Need a delivery solution?</h2><p>Start with your route and shipment requirements.</p><Link className="button" href="/support">Contact COURIER</Link></div></section>
      </main>
    </PageFrame>
  );
}

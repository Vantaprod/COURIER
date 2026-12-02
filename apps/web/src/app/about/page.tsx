import { PageFrame } from "../components";

export default function AboutPage() {
  return (
    <PageFrame>
      <main>
        <section className="page-hero"><div className="container page-hero-inner"><span className="eyebrow">About COURIER</span><h1>A clearer way to move forward.</h1><p>COURIER is building a logistics and delivery platform for individuals, businesses, merchants and professional riders.</p></div></section>
        <section className="section"><div className="container split-section"><div className="split-copy"><span className="eyebrow">Our mission</span><h2>Connect every delivery.</h2><p>Bring people, parcels and destinations into a more coordinated delivery experience through reliable operations and practical technology.</p></div><div className="split-visual"><div className="split-visual-inner"><div className="network-map" /></div></div></div></section>
        <section className="section section-soft"><div className="container"><div className="section-heading"><div><span className="eyebrow">Operating model</span><h2>Technology meets<br />local execution.</h2></div></div><div className="card-grid"><article className="feature-card"><h3>Customer experience</h3><p>A direct and understandable journey from booking through delivery.</p></article><article className="feature-card"><h3>Connected operations</h3><p>Coordination across dispatch, rider movement and shipment information.</p></article><article className="feature-card"><h3>Scalable platform</h3><p>Digital foundations for future integrations and wider service coverage.</p></article></div></div></section>
      </main>
    </PageFrame>
  );
}

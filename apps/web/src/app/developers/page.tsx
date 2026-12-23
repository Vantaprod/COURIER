import Link from 'next/link';
import { PageFrame } from '../components';

export default function DevelopersPage() {
  return (
    <PageFrame>
      <main>
        <section className="page-hero">
          <div className="container page-hero-inner">
            <span className="eyebrow">Developers</span>
            <h1>Build with the COURIER API.</h1>
            <p>Use your partner API key to request quotes, create shipments, follow delivery events and receive webhooks.</p>
          </div>
        </section>

        <section className="section">
          <div className="container">
            <div className="card-grid">
              <article className="feature-card">
                <h3>Authentication</h3>
                <p>Send your key as <code>Authorization: Bearer cr_test_...</code> or use the <code>x-api-key</code> header.</p>
              </article>
              <article className="feature-card">
                <h3>Quotes and shipments</h3>
                <p>Call <code>POST /api/v1/quotes</code>, then <code>POST /api/v1/quotes/:id/accept</code> to create a shipment and delivery.</p>
              </article>
              <article className="feature-card">
                <h3>Tracking and proof</h3>
                <p>Track publicly with <code>/api/v1/public/tracking/:trackingCode</code>. Completion requires proof of delivery before a shipment can become <code>DELIVERED</code>.</p>
              </article>
            </div>

            <div className="status-panel" style={{ marginTop: 32 }}>
              <h2 style={{ color: 'var(--navy)', marginTop: 0 }}>Environment access</h2>
              <p>New partner accounts receive a sandbox test key. Live production keys are available only after administrative approval and partner verification.</p>
              <p>OpenAPI contract: <code>/api/v1/openapi.json</code></p>
              <Link className="button" href="/partners">Create a sandbox account</Link>
            </div>
          </div>
        </section>
      </main>
    </PageFrame>
  );
}
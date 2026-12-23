'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { PageFrame } from '../components';

interface SignupResult {
  partner: { id: string; name: string; email: string; status: string };
  apiKey: string;
  keyPrefix: string;
  environment: string;
  note?: string;
}

export default function PartnersPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SignupResult | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setMessage('');
    setResult(null);
    try {
      const response = await fetch('/api/partners/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email }),
      });
      const body = (await response.json()) as SignupResult & { message?: string; error?: string };
      if (!response.ok) {
        throw new Error(body.message || 'Partner signup failed.');
      }
      setResult(body);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Partner signup failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageFrame>
      <main>
        <section className="page-hero">
          <div className="container page-hero-inner">
            <span className="eyebrow">Partners</span>
            <h1>Connect your business to COURIER.</h1>
            <p>Register for sandbox API access. Production access requires administrative approval and partner verification.</p>
          </div>
        </section>

        <section className="section">
          <div className="container split-section">
            <div className="split-copy">
              <span className="eyebrow">Sandbox access</span>
              <h2>Start with test keys.</h2>
              <p>Sandbox accounts can create quotes, shipments and webhook subscriptions without affecting live delivery operations.</p>
              <div className="card-grid" style={{ gridTemplateColumns: '1fr', marginTop: 26 }}>
                <article className="feature-card">
                  <h3>One-time key display</h3>
                  <p>API keys are hashed at rest and shown only once at creation.</p>
                </article>
                <article className="feature-card">
                  <h3>Production approval</h3>
                  <p>Live keys are enabled only after a COURIER administrator approves the partner account.</p>
                </article>
              </div>
              <p style={{ marginTop: 20 }}>
                Need the API details? <Link className="text-link" href="/developers">Read the developer guide →</Link>
              </p>
            </div>

            <div>
              {result ? (
                <div className="status-panel">
                  <span className="eyebrow">Partner registered</span>
                  <h2 style={{ color: 'var(--navy)', marginTop: 0 }}>{result.partner.name}</h2>
                  <p>Status: <strong>{result.partner.status}</strong>. Environment: <strong>{result.environment}</strong>.</p>
                  <p className="form-message" role="status" aria-live="polite">
                    Save this API key now. It cannot be retrieved again.
                  </p>
                  <pre style={{ overflowX: 'auto', padding: 16, borderRadius: 8, background: 'var(--surface)' }}>
                    <code>{result.apiKey}</code>
                  </pre>
                  <p>{result.note}</p>
                  <Link className="button" href="/developers">Open developer guide</Link>
                </div>
              ) : (
                <div className="status-panel">
                  <h2 style={{ color: 'var(--navy)', marginTop: 0 }}>Create a sandbox partner</h2>
                  <form className="form-grid" onSubmit={submit}>
                    <div className="field field-full">
                      <label htmlFor="partner-name">Company name</label>
                      <input
                        id="partner-name"
                        maxLength={160}
                        minLength={2}
                        onChange={(event) => setName(event.target.value)}
                        required
                        value={name}
                      />
                    </div>
                    <div className="field field-full">
                      <label htmlFor="partner-email">Work email</label>
                      <input
                        id="partner-email"
                        maxLength={254}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                        type="email"
                        value={email}
                      />
                    </div>
                    <button className="button" disabled={submitting} type="submit">
                      {submitting ? 'Creating account...' : 'Create sandbox account'}
                    </button>
                    <p className="form-message" role="status" aria-live="polite">{message}</p>
                  </form>
                </div>
              )}
            </div>
          </div>
        </section>
      </main>
    </PageFrame>
  );
}
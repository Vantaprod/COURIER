'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { PageFrame } from '../components';

interface AuthResult {
  user?: { role: string };
  error?: string;
  message?: string;
}

export default function AuthPage() {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setMessage('');
    try {
      const response = await fetch(creating ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          creating ? { email, password, fullName } : { email, password },
        ),
      });
      const result = (await response.json()) as AuthResult;
      if (!response.ok) {
        throw new Error(result.message || 'Sign in failed.');
      }
      if (result.user?.role === 'RIDER') {
        setMessage('Rider accounts use the COURIER RIDERS mobile app.');
        return;
      }
      router.push(
        result.user?.role === 'ADMIN' || result.user?.role === 'DISPATCHER'
          ? '/dispatch'
          : '/delivery/new',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageFrame>
      <main>
        <section className="page-hero">
          <div className="container page-hero-inner">
            <span className="eyebrow">{creating ? 'Create your account' : 'Welcome back'}</span>
            <h1>{creating ? 'Move something forward.' : 'Your next move, made clear.'}</h1>
            <p>
              Customer accounts can book deliveries and follow authorized
              shipments. Rider accounts are provisioned by COURIER operations.
            </p>
          </div>
        </section>
        <section className="section">
          <div className="container">
            <form className="status-panel auth-form" onSubmit={submit}>
              {creating && (
                <label className="field">
                  <span>Full name</span>
                  <input
                    autoComplete="name"
                    maxLength={120}
                    minLength={2}
                    onChange={(event) => setFullName(event.target.value)}
                    required
                    value={fullName}
                  />
                </label>
              )}
              <label className="field">
                <span>Email address</span>
                <input
                  autoComplete="email"
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  type="email"
                  value={email}
                />
              </label>
              <label className="field">
                <span>Password</span>
                <input
                  autoComplete={creating ? 'new-password' : 'current-password'}
                  minLength={creating ? 12 : 1}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type="password"
                  value={password}
                />
                {creating && <small>Use at least 12 characters.</small>}
              </label>
              <button className="button" disabled={submitting} type="submit">
                {submitting ? 'Please wait…' : creating ? 'Create customer account' : 'Sign in'}
              </button>
              <p className="form-message" role="status" aria-live="polite">{message}</p>
              <button
                className="auth-switch"
                onClick={() => {
                  setCreating((current) => !current);
                  setMessage('');
                }}
                type="button"
              >
                {creating ? 'Already have an account? Sign in.' : 'New to COURIER? Create an account.'}
              </button>
              <Link className="auth-help" href="/support">Need help signing in?</Link>
            </form>
          </div>
        </section>
      </main>
    </PageFrame>
  );
}

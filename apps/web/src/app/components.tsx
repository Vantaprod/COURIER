import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

export function Brand() {
  return (
    <Link className="brand" href="/" aria-label="COURIER Global Logistics home">
      <Image
        className="brand-logo"
        src="/courier-global-logistics.png"
        alt="COURIER Global Logistics"
        width={1536}
        height={1024}
        priority
      />
    </Link>
  );
}

export function Header() {
  return (
    <header className="site-header">
      <div className="container header-inner">
        <Brand />
        <nav className="main-nav" aria-label="Main navigation">
          <Link href="/track">Track</Link>
          <Link href="/services">Services</Link>
          <Link href="/partners">Partners</Link>
          <Link href="/developers">Developers</Link>
          <Link href="/about">About</Link>
          <Link href="/support">Support</Link>
        </nav>
        <Link className="nav-cta" href="/delivery/new">Get Started</Link>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div>
          <Brand />
          <p>Reliable logistics and delivery for individuals and businesses.</p>
        </div>
        <div>
          <h3>Platform</h3>
          <Link href="/track">Track shipment</Link>
          <Link href="/services">Services</Link>
          <Link href="/partners">Partners</Link>
          <Link href="/developers">Developers</Link>
          <Link href="/business">Business solutions</Link>
        </div>
        <div>
          <h3>Company</h3>
          <Link href="/about">About COURIER</Link>
          <Link href="/riders">COURIER RIDERS</Link>
          <Link href="/support">Support</Link>
        </div>
        <div>
          <h3>Support</h3>
          <Link href="/support">Contact us</Link>
          <Link href="/support#faq">FAQs</Link>
          <a href="mailto:hello@courier.example">hello@courier.example</a>
        </div>
      </div>
      <div className="container footer-bottom">
        <span>© 2026 COURIER</span>
        <span>Deliver Faster. Further.</span>
      </div>
    </footer>
  );
}

export function PageFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <Header />
      {children}
      <Footer />
    </>
  );
}

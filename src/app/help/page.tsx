import Link from "next/link";
import { ArrowRight, Database, ShieldCheck, Workflow } from "lucide-react";

export default function HelpPage() {
  return (
    <div>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Operations support</p>
          <h1>Help &amp; support</h1>
          <p>Use the operational controls and audit workflows safely.</p>
        </div>
      </div>

      <section className="metrics-grid">
        <article className="metric-card">
          <span className="metric-icon"><Workflow /></span>
          <h2>Start with job orders</h2>
          <p>Create an order, reserve stock, then start a production session.</p>
        </article>
        <article className="metric-card">
          <span className="metric-icon"><Database /></span>
          <h2>Preserve traceability</h2>
          <p>Use container, batch and bay references when posting transactions.</p>
        </article>
        <article className="metric-card">
          <span className="metric-icon"><ShieldCheck /></span>
          <h2>Separate QC sign-offs</h2>
          <p>Complete the shift handover before submitting final job-order QC.</p>
        </article>
      </section>

      <section className="panel module-control">
        <p className="eyebrow">Common workflow</p>
        <h2>Receiving to final approval</h2>
        <p>
          Receive stock, reserve it for an order, record production output, complete
          the shift handover, and submit final QC. Each committed action retains an
          audit and movement record.
        </p>
        <Link href="/job-orders" className="text-button">
          Open job orders <ArrowRight />
        </Link>
      </section>
    </div>
  );
}

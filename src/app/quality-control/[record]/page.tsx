import Link from "next/link";
import { ArrowLeft, ClipboardCheck, FilePenLine } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { ModuleActionButton } from "@/components/module-action-button";
import { canAccessSection } from "@/lib/access";
import { getCurrentUser } from "@/lib/current-user";
import { getQcRecord } from "@/lib/data/qc-record";

export const dynamic = "force-dynamic";

export default async function QcRecordPage({
  params,
}: {
  params: Promise<{ record: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canAccessSection(user, "quality-control")) redirect("/");
  const { record: encodedRecord } = await params;
  const record = await getQcRecord(decodeURIComponent(encodedRecord));
  if (!record) notFound();
  const canCorrect = user.roles.includes("ADMIN") || user.roles.includes("QC");

  return (
    <div>
      <div className="page-heading job-detail-heading">
        <div>
          <Link href="/quality-control" className="text-button">
            <ArrowLeft /> All QC records
          </Link>
          <p className="eyebrow">QC record details</p>
          <h1>{record.sessionNumber}</h1>
          <p>{record.jobNumber} · {record.product} · {record.shift}</p>
        </div>
        <div className="heading-actions">
          {canCorrect && record.signedAt && (
            <ModuleActionButton
              section="quality-control"
              action="correct"
              label="Add correction"
              initialValues={{
                correction_type: "SHIFT_HANDOVER",
                reference: record.sessionNumber,
              }}
              hiddenFields={["correction_type", "reference"]}
              help="The signed handover remains unchanged. This correction is appended to its audit history."
              submitLabel="Record correction"
            />
          )}
        </div>
      </div>

      <section className="metrics-grid">
        <article className="metric-card"><span className="metric-label">Packed</span><div className="metric-value"><strong>{formatNumber(record.packedKg)} kg</strong></div><div className="metric-foot">Signed production output</div></article>
        <article className="metric-card"><span className="metric-label">Boxes / pallets</span><div className="metric-value"><strong>{record.boxes} / {record.pallets}</strong></div><div className="metric-foot">Completed quantities</div></article>
        <article className="metric-card"><span className="metric-label">Waste / variance</span><div className="metric-value"><strong>{formatNumber(record.wasteKg)} / {formatNumber(record.varianceKg)} kg</strong></div><div className="metric-foot">Recorded separately</div></article>
        <article className="metric-card"><span className="metric-label">QC status</span><div className="metric-value"><strong>{record.signedAt ? "Signed" : "Review"}</strong></div><div className="metric-foot">{record.qcName}</div></article>
      </section>

      <div className="module-grid">
        <section className="panel job-detail-panel">
          <p className="eyebrow">Signed values</p>
          <h2>Production reconciliation</h2>
          <div className="availability-list">
            <div><span>Starting weight</span><strong>{formatNumber(record.startingWeightKg)} kg</strong></div>
            <div><span>Packed weight</span><strong>{formatNumber(record.packedKg)} kg</strong></div>
            <div><span>Recorded waste</span><strong>{formatNumber(record.wasteKg)} kg</strong></div>
            <div><span>Remaining weight</span><strong>{formatNumber(record.remainingWeightKg)} kg</strong></div>
            <div><span>Unexplained variance</span><strong className={record.varianceKg !== 0 ? "danger-text" : "positive-text"}>{formatNumber(record.varianceKg)} kg</strong></div>
          </div>
          <div className="qc-original-notes">
            <ClipboardCheck />
            <div><strong>Original handover note</strong><p>{record.handoverNotes || "No notes recorded."}</p><small>{record.signedAt ? `Signed ${formatDate(record.signedAt)}` : "Not signed"}</small></div>
          </div>
        </section>
        <aside className="panel job-detail-panel qc-correction-history">
          <p className="eyebrow">Correction history</p>
          <h2>{record.corrections.length} correction{record.corrections.length === 1 ? "" : "s"}</h2>
          {record.corrections.length ? (
            <div className="qc-correction-list">
              {record.corrections.map((correction) => (
                <article key={correction.id}>
                  <FilePenLine />
                  <div>
                    <strong>{correction.type.replaceAll("_", " ")}</strong>
                    <p>{correction.notes}</p>
                    <small>{correction.requestedBy} · {formatDate(correction.createdAt)}</small>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="empty-detail">No corrections have been recorded for this QC record.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 3 }).format(value);
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

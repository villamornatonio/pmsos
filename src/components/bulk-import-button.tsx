"use client";

import { Download, FileUp, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

export function BulkImportButton({
  section,
}: {
  section: "inventory" | "job-orders";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [fileName, setFileName] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const form = new FormData(event.currentTarget);
      form.set("section", section);
      const response = await fetch("/api/bulk-import", {
        method: "POST",
        body: form,
      });
      const result = (await response.json()) as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? "Import failed.");
      setOpen(false);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Import failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button className="button" onClick={() => setOpen(true)}>
        <FileUp /> Bulk import
      </button>
      {open && (
        <div className="dialog-backdrop">
          <form className="action-dialog bulk-import-dialog" onSubmit={submit}>
            <div className="dialog-heading">
              <div>
                <span className="eyebrow">All rows or no rows</span>
                <h2>Bulk import {section === "inventory" ? "inventory" : "job orders"}</h2>
                <p className="dialog-help">
                  Download the Excel template, replace the example row, and upload the completed workbook.
                  Any invalid row cancels the entire import.
                </p>
              </div>
              <button className="icon-button" type="button" onClick={() => setOpen(false)} aria-label="Close">
                <X />
              </button>
            </div>
            <div className="bulk-import-steps">
              <a
                className="button"
                href={`/api/bulk-import/template?section=${section}`}
              >
                <Download /> Download XLSX template
              </a>
              <label className="bulk-file-picker">
                <span>Choose completed workbook</span>
                <input
                  name="file"
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  required
                  onChange={(event) =>
                    setFileName(event.currentTarget.files?.[0]?.name ?? "")
                  }
                />
                <strong>{fileName || "No file selected"}</strong>
              </label>
            </div>
            <div className="bulk-import-notes">
              <strong>Before importing</strong>
              <ul>
                <li>Use exact active product, bay, container-type and packaging SKU names.</li>
                <li>Dates may use Excel date/time values.</li>
                <li>Container and job-order IDs must be unique.</li>
                <li>Maximum: 1,000 rows and 5 MB per workbook.</li>
              </ul>
            </div>
            {error && <div className="auth-error">{error}</div>}
            <div className="dialog-actions">
              <button type="button" className="button" onClick={() => setOpen(false)}>Cancel</button>
              <button className="button primary" disabled={pending}>
                {pending ? "Importing…" : "Import workbook"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

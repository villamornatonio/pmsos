"use client";

import { Printer, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import type { JobOrder } from "@/lib/types";

export function PalletLabelButton({
  order,
  compact = false,
}: {
  order: JobOrder;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const palletCount = Math.max(
    1,
    order.pallets || Math.ceil(order.boxes / Math.max(1, order.boxesPerPallet)),
  );
  const qrDetails = {
    order: order.number,
    product: order.product,
    customer: order.customer,
    packedKg: order.packedKg,
    boxes: order.boxes,
    pallets: palletCount,
    qc: order.qc,
    shift: order.shift,
    status: order.status,
  };

  return (
    <>
      <button
        className={`button ${compact ? "compact" : "primary"}`}
        type="button"
        onClick={() => setOpen(true)}
      >
        <Printer />
        Print pallet label
      </button>
      {open && (
        <div className="dialog-backdrop pallet-label-backdrop" role="presentation">
          <section
            className="pallet-label-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pallet-label-title"
          >
            <div className="dialog-heading pallet-label-toolbar">
              <div>
                <span className="eyebrow">Completed job order</span>
                <h2 id="pallet-label-title">Pallet labels</h2>
                <p className="dialog-help">
                  {palletCount} label{palletCount === 1 ? "" : "s"} ready for{" "}
                  {order.number}.
                </p>
              </div>
              <div className="pallet-label-toolbar-actions">
                <button
                  className="button primary"
                  type="button"
                  onClick={() => window.print()}
                >
                  <Printer />
                  Print
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Close pallet labels"
                  onClick={() => setOpen(false)}
                >
                  <X />
                </button>
              </div>
            </div>
            <div className="pallet-label-sheet">
              {Array.from({ length: palletCount }, (_, index) => (
                <article className="pallet-label" key={index}>
                  <header>
                    <div>
                      <span>Forage Production OS</span>
                      <strong>{order.number}</strong>
                    </div>
                    <b>
                      Pallet {index + 1}/{palletCount}
                    </b>
                  </header>
                  <div className="pallet-label-body">
                    <div className="pallet-label-details">
                      <div>
                        <span>Product</span>
                        <strong>{order.product}</strong>
                      </div>
                      <div>
                        <span>Customer</span>
                        <strong>{order.customer}</strong>
                      </div>
                      <div>
                        <span>Net packed weight</span>
                        <strong>{formatNumber(order.packedKg)} kg</strong>
                      </div>
                      <div>
                        <span>Total output</span>
                        <strong>
                          {order.boxes} boxes · {palletCount} pallets
                        </strong>
                      </div>
                      <div>
                        <span>QC / shift</span>
                        <strong>
                          {order.qc} · {order.shift}
                        </strong>
                      </div>
                      <div>
                        <span>Status</span>
                        <strong>Completed · Final QC signed</strong>
                      </div>
                    </div>
                    <div className="pallet-label-qr">
                      <QRCodeSVG
                        value={JSON.stringify({
                          ...qrDetails,
                          pallet: index + 1,
                          palletCount,
                        })}
                        size={132}
                        level="M"
                        marginSize={2}
                      />
                      <span>Scan job details</span>
                    </div>
                  </div>
                  <footer>
                    <span>Keep refrigerated / frozen as required</span>
                    <strong>{order.number}</strong>
                  </footer>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-NZ", {
    maximumFractionDigits: 1,
  }).format(value);
}

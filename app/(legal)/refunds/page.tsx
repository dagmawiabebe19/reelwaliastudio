import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";
import { REFUNDS } from "@/lib/legal/refunds";

export const metadata: Metadata = {
  title: "Refund Policy | ReelWalia Studio",
  description: "When credits bought in ReelWalia Studio can be refunded.",
};

export default function RefundsPage() {
  return <LegalPage title="Refund Policy" text={REFUNDS} />;
}

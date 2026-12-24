import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";
import { TERMS } from "@/lib/legal/terms";

export const metadata: Metadata = {
  title: "Terms of Service | ReelWalia Studio",
  description: "The rules for using ReelWalia Studio.",
};

export default function TermsPage() {
  return <LegalPage title="Terms of Service" text={TERMS} />;
}

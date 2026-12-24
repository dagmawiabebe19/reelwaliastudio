import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";
import { PRIVACY } from "@/lib/legal/privacy";

export const metadata: Metadata = {
  title: "Privacy Policy | ReelWalia Studio",
  description: "What ReelWalia Studio collects and how it is used.",
};

export default function PrivacyPage() {
  return <LegalPage title="Privacy Policy" text={PRIVACY} />;
}

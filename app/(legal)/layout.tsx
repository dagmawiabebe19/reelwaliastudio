import type { ReactNode } from "react";
import { BrandWordmark } from "@/components/brand/BrandWordmark";
import { LegalLinks } from "@/components/legal/LegalLinks";

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background px-6 py-10">
      <div className="mx-auto max-w-2xl">
        <header className="mb-10 flex flex-wrap items-end justify-between gap-4">
          <BrandWordmark />
          <LegalLinks />
        </header>
        <main>{children}</main>
      </div>
    </div>
  );
}

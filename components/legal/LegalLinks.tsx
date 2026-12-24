import Link from "next/link";
import { LEGAL_PAGES } from "@/lib/legal/paths";

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav aria-label="Policies" className={`flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted ${className}`}>
      {LEGAL_PAGES.map((page) => (
        <Link key={page.path} href={page.path} className="focus-ring rounded hover:text-foreground">
          {page.label}
        </Link>
      ))}
    </nav>
  );
}

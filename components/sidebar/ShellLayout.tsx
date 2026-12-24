"use client";

import { useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { ICON_MD, ICON_STROKE } from "@/components/ui/icon";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { StudioNavProvider } from "@/components/sidebar/studio-nav-context";
import { CopilotShellHost } from "@/components/copilot/CopilotShellHost";
import { PriceProvider } from "@/components/credits/PriceProvider";
import { CopilotWorkspaceProvider } from "@/components/copilot/CopilotWorkspaceProvider";
import type { CreditBalance } from "@/lib/credits/types";

const EPISODE_STUDIO_PATH = /^\/series\/[^/]+\/episodes\/[^/]+\/?$/;

interface ShellLayoutProps {
  children: ReactNode;
  userEmail: string | null;
  creditBalance: CreditBalance | null;
  isAdmin: boolean;
  pendingApprovalsCount?: number;
}

export function ShellLayout(props: ShellLayoutProps) {
  return (
    <PriceProvider unit={props.isAdmin ? "usd" : "credits"}>
      <Shell {...props} />
    </PriceProvider>
  );
}

function Shell({
  children,
  userEmail,
  creditBalance,
  isAdmin,
  pendingApprovalsCount = 0,
}: ShellLayoutProps) {
  const pathname = usePathname();
  const isEpisodeStudio = EPISODE_STUDIO_PATH.test(pathname);
  const [navOpen, setNavOpen] = useState(false);

  const navContext = useMemo(
    () => ({
      openNav: () => setNavOpen(true),
    }),
    [],
  );

  const sidebar = (onNavigate?: () => void) => (
    <Sidebar
      userEmail={userEmail}
      creditBalance={creditBalance}
      isAdmin={isAdmin}
      pendingApprovalsCount={pendingApprovalsCount}
      onNavigate={onNavigate}
    />
  );
  const drawer = navOpen ? (
    <>
      <button
        type="button"
        className="fixed inset-0 z-40 bg-black/60"
        onClick={() => setNavOpen(false)}
        aria-label="Close menu"
      />
      <div className="fixed inset-y-0 left-0 z-50 shadow-2xl">{sidebar(() => setNavOpen(false))}</div>
    </>
  ) : null;

  if (isEpisodeStudio) {
    return (
      <CopilotWorkspaceProvider>
        <StudioNavProvider value={navContext}>
          <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
            {drawer}
            <CopilotShellHost layout="episode-studio">
              <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</main>
            </CopilotShellHost>
          </div>
        </StudioNavProvider>
      </CopilotWorkspaceProvider>
    );
  }

  return (
    <CopilotWorkspaceProvider>
      <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground lg:flex-row">
        <div className="hidden lg:block">{sidebar()}</div>
        {drawer}
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 lg:hidden">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            className="studio-toolbar-btn"
            aria-label="Menu"
          >
            <Menu className={ICON_MD} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
          <span className="font-display text-base">ReelWalia Studio</span>
        </header>
        <CopilotShellHost layout="sidebar">
          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-5xl px-4 py-6 lg:px-10 lg:py-10">{children}</div>
          </main>
        </CopilotShellHost>
      </div>
    </CopilotWorkspaceProvider>
  );
}

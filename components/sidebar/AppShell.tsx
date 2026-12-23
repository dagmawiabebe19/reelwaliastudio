import type { ReactNode } from "react";
import { getSessionUser } from "@/lib/auth/getUser";
import { isAdmin } from "@/lib/auth/isAdmin";
import { countPendingApprovals } from "@/lib/admin/approvals";
import { getBalance } from "@/lib/credits/balance";
import type { CreditBalance } from "@/lib/credits/types";
import { ShellLayout } from "@/components/sidebar/ShellLayout";

interface AppShellProps {
  children: ReactNode;
}

export async function AppShell({ children }: AppShellProps) {
  const user = await getSessionUser();
  const userEmail = user?.email ?? null;
  let creditBalance: CreditBalance | null = null;
  let userIsAdmin = false;
  let pendingApprovalsCount = 0;

  if (user) {
    [creditBalance, [userIsAdmin, pendingApprovalsCount]] = await Promise.all([
      getBalance(user.id),
      isAdmin(user.id).then(
        async (admin): Promise<[boolean, number]> => [admin, admin ? await countPendingApprovals() : 0],
      ),
    ]);
  }

  return (
    <ShellLayout
      userEmail={userEmail}
      creditBalance={creditBalance}
      isAdmin={userIsAdmin}
      pendingApprovalsCount={pendingApprovalsCount}
    >
      {children}
    </ShellLayout>
  );
}

/** Policy pages anyone can read without signing in. */
export const LEGAL_PAGES = [
  { path: "/terms", label: "Terms" },
  { path: "/privacy", label: "Privacy" },
  { path: "/refunds", label: "Refunds" },
] as const;

export function isLegalPath(pathname: string): boolean {
  return LEGAL_PAGES.some((page) => page.path === pathname);
}

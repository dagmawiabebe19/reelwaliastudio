"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setShowHiddenAction } from "@/app/(app)/series/[id]/actions";
import { Button } from "@/components/ui/Button";

/** Puts a show away or brings it back. Nothing is deleted. */
export function HideShowButton({
  seriesId,
  hidden,
  kind = "show",
}: {
  seriesId: string;
  hidden: boolean;
  kind?: "show" | "ad";
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function toggle() {
    setError("");
    startTransition(async () => {
      const result = await setShowHiddenAction(seriesId, !hidden);
      if (result.error) setError(result.error);
      else if (!hidden) router.push(kind === "ad" ? "/ads" : "/projects");
    });
  }

  return (
    <span className="flex shrink-0 items-center gap-2">
      {error ? (
        <span role="alert" className="text-sm text-muted">
          {error}
        </span>
      ) : null}
      <Button type="button" variant="ghost" onClick={toggle} disabled={pending}>
        {hidden ? "Unhide" : `Hide ${kind}`}
      </Button>
    </span>
  );
}

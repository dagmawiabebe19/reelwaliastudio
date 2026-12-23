"use client";

import { useState, useTransition } from "react";
import { testHappyWanConnectionAction } from "@/app/(app)/admin/video/actions";
import { Button } from "@/components/ui/Button";

export function TestHappyWanButton() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  return (
    <div className="space-y-2">
      <Button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => setResult(await testHappyWanConnectionAction()))
        }
      >
        {pending ? "Testing…" : "Test connection (free)"}
      </Button>
      {result ? (
        <p role="status" className={`text-sm ${result.ok ? "text-emerald-300" : "text-red-300"}`}>
          {result.message}
        </p>
      ) : null}
    </div>
  );
}

import { TestHappyWanButton } from "@/components/admin/TestHappyWanButton";
import { getVideoModelOptions } from "@/lib/ai/registry";
import { DEFAULT_VIDEO_MODEL_ID, VIDEO_MODELS } from "@/lib/ai/video/catalog";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { formatUsd } from "@/lib/credits/format";

export const dynamic = "force-dynamic";

export default async function AdminVideoPage() {
  await requireAdmin();
  const configured = new Set(
    getVideoModelOptions()
      .filter((model) => model.configured)
      .map((model) => model.id),
  );

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Admin</p>
        <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
          Video models
        </h1>
        <p className="max-w-3xl text-sm text-muted">
          Pick a model per shot in the episode studio. New shots use HappyWan.
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-foreground">HappyWan connection</h2>
        <TestHappyWanButton />
      </section>

      <ul className="divide-y divide-border rounded-lg border border-border">
        {VIDEO_MODELS.map((model) => (
          <li key={model.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="font-medium text-foreground">
                {model.label}
                {model.id === DEFAULT_VIDEO_MODEL_ID ? (
                  <span className="ml-2 text-xs text-accent">Default</span>
                ) : null}
              </p>
              <p className="mt-1 text-sm text-muted">{model.bestFor}</p>
              {model.accessNote ? (
                <p className="mt-1 text-sm text-amber-200">{model.accessNote}</p>
              ) : null}
            </div>
            <div className="text-sm text-muted sm:text-right">
              <p>
                {configured.has(model.id) ? "Key added" : `Needs ${model.envKeys.join(" and ")}`}
              </p>
              <p className="mt-1">
                {model.minSeconds}–{model.maxSeconds}s ·{" "}
                {formatUsd(model.usdPerSecond[model.finalResolution] ?? 0)}/s at{" "}
                {model.finalResolution}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

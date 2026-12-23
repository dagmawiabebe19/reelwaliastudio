import { Skeleton } from "@/components/ui/Skeleton";

/** Shown the moment a link is clicked, while the page's own data is on its way. */
export function PageLoading({ tiles = 6 }: { tiles?: number }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-8">
      <Skeleton className="h-9 w-56 max-w-full rounded-md" />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: tiles }, (_, i) => (
          <Skeleton key={i} className="aspect-[3/4] w-full rounded-lg" />
        ))}
      </div>
    </div>
  );
}

export function FormLoading() {
  return (
    <div role="status" aria-label="Loading" className="mx-auto max-w-2xl space-y-6">
      <Skeleton className="h-9 w-64 max-w-full rounded-md" />
      <Skeleton className="h-48 w-full rounded-lg" />
      <Skeleton className="h-11 w-40 rounded-md" />
    </div>
  );
}

export function EpisodeLoading() {
  return (
    <div role="status" aria-label="Loading" className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4">
        <Skeleton className="h-6 w-48 rounded-md" />
      </div>
      <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
        <Skeleton className="h-32 w-full rounded-lg" />
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="aspect-[9/16] w-full rounded-lg" />
          ))}
        </div>
      </div>
    </div>
  );
}

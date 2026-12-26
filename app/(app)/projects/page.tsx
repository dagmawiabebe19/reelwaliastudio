import Link from "next/link";
import { ShowList } from "@/components/home/HomeDashboard";
import { PageHeader } from "@/components/ui/PageHeader";
import { isAd } from "@/lib/ads/settings";
import { getShowPosters } from "@/lib/dashboard/show-posters";
import { listProjects } from "@/lib/db/projects";
import { listAllSeries } from "@/lib/db/series";
import { isHiddenShow } from "@/lib/episode-plan/series";
import { HideShowButton } from "@/components/series/HideShowButton";

export default async function ShowsPage() {
  const [all, allProjects] = await Promise.all([listAllSeries(), listProjects()]);
  // Ads have their own page.
  const every = all.filter((show) => !isAd(show));
  const shows = every.filter((show) => !isHiddenShow(show));
  const hidden = every.filter(isHiddenShow);
  // A folder goes away with its shows. An empty one stays, so it can be filled.
  const projects = allProjects.filter(
    (project) =>
      shows.some((show) => show.project_id === project.id) ||
      !hidden.some((show) => show.project_id === project.id),
  );
  const posters = await getShowPosters(shows.map((show) => show.id)).catch(
    () => new Map<string, string>(),
  );

  return (
    <section>
      <PageHeader
        title="Shows"
        actions={
          <Link href="/new" className="focus-ring studio-btn studio-btn-primary">
            Make a new series
          </Link>
        }
      />
      {shows.length ? (
        <ShowList shows={shows.map(({ id, title }) => ({ id, title, poster: posters.get(id) ?? null }))} />
      ) : (
        <p className="text-sm text-muted">
          No shows yet. Press Make a new series and tell your idea.
        </p>
      )}
      {hidden.length ? (
        <details className="mt-8 text-sm text-muted">
          <summary className="focus-ring inline-block cursor-pointer rounded hover:text-foreground">
            Hidden shows ({hidden.length})
          </summary>
          <ul className="mt-2 max-w-md space-y-1">
            {hidden.map((show) => (
              <li key={show.id} className="flex items-center justify-between gap-3">
                <Link href={`/series/${show.id}`} className="focus-ring min-w-0 truncate rounded hover:text-foreground">
                  {show.title}
                </Link>
                <HideShowButton seriesId={show.id} hidden />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {projects.length > 1 ? (
        <details className="mt-8 text-sm text-muted">
          <summary className="focus-ring inline-block cursor-pointer rounded hover:text-foreground">
            Project folders
          </summary>
          <ul className="mt-2 space-y-1">
            {projects.map((project) => (
              <li key={project.id}>
                <Link href={`/projects/${project.id}`} className="focus-ring rounded hover:text-foreground">
                  {project.name}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

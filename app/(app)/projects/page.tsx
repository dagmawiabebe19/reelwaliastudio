import Link from "next/link";
import { ShowList } from "@/components/home/HomeDashboard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getShowPosters } from "@/lib/dashboard/show-posters";
import { listProjects } from "@/lib/db/projects";
import { listAllSeries } from "@/lib/db/series";

export default async function ShowsPage() {
  const [shows, projects] = await Promise.all([listAllSeries(), listProjects()]);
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
      {projects.length ? (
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

import Link from "next/link";
import { ShowList } from "@/components/home/HomeDashboard";
import { PageHeader } from "@/components/ui/PageHeader";
import { listProjects } from "@/lib/db/projects";
import { listAllSeries } from "@/lib/db/series";

export default async function ShowsPage() {
  const [shows, projects] = await Promise.all([listAllSeries(), listProjects()]);

  return (
    <section>
      <PageHeader
        title="Shows"
        actions={
          <Link href="/new" className="focus-ring studio-btn studio-btn-primary">
            New episode
          </Link>
        }
      />
      {shows.length ? (
        <ShowList shows={shows.map(({ id, title }) => ({ id, title }))} />
      ) : (
        <p className="text-sm text-muted">
          No shows yet. Press New episode and give your first show a name.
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

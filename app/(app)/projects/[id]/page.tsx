import Link from "next/link";
import { notFound } from "next/navigation";
import { ShowList } from "@/components/home/HomeDashboard";
import { CollapsibleCreateSeriesForm } from "@/components/series/CollapsibleCreateSeriesForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { isAd } from "@/lib/ads/settings";
import { getShowPosters } from "@/lib/dashboard/show-posters";
import { getProject } from "@/lib/db/projects";
import { listSeriesByProject } from "@/lib/db/series";
import { isHiddenShow } from "@/lib/episode-plan/series";

interface ProjectDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function ProjectDetailPage({ params }: ProjectDetailPageProps) {
  const { id } = await params;
  const [project, every] = await Promise.all([getProject(id), listSeriesByProject(id)]);
  if (!project) notFound();
  const series = every.filter((show) => !isHiddenShow(show) && !isAd(show));
  const posters = await getShowPosters(series.map((item) => item.id)).catch(
    () => new Map<string, string>(),
  );

  return (
    <section>
      <PageHeader
        title={project.name}
        actions={
          <Link href="/projects" className="link-muted text-sm">
            All shows
          </Link>
        }
      />
      <ShowList shows={series.map((item) => ({ id: item.id, title: item.title, poster: posters.get(item.id) ?? null }))} />
      <div className="mt-6">
        <CollapsibleCreateSeriesForm projectId={project.id} />
      </div>
    </section>
  );
}

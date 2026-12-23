import Link from "next/link";
import { notFound } from "next/navigation";
import { ShowList } from "@/components/home/HomeDashboard";
import { CollapsibleCreateSeriesForm } from "@/components/series/CollapsibleCreateSeriesForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { getProject } from "@/lib/db/projects";
import { listSeriesByProject } from "@/lib/db/series";

interface ProjectDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function ProjectDetailPage({ params }: ProjectDetailPageProps) {
  const { id } = await params;
  const [project, series] = await Promise.all([getProject(id), listSeriesByProject(id)]);
  if (!project) notFound();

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
      <ShowList shows={series.map((item) => ({ id: item.id, title: item.title }))} />
      <div className="mt-6">
        <CollapsibleCreateSeriesForm projectId={project.id} />
      </div>
    </section>
  );
}

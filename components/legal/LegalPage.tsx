import ReactMarkdown from "react-markdown";

const UPDATED = "December 24, 2026";

export function LegalPage({ title, text }: { title: string; text: string }) {
  return (
    <article>
      <h1 className="font-display text-4xl font-bold tracking-tight text-foreground">{title}</h1>
      <p className="mt-1 text-sm text-muted">Last updated {UPDATED}</p>
      <div className="prose-brief mt-6 [&_ol]:list-decimal [&_ul]:list-disc">
        <ReactMarkdown>{text}</ReactMarkdown>
      </div>
    </article>
  );
}

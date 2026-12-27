import { READER_LABELS, type ReaderNote, type SeasonStory } from "@/lib/writer/story";

/** The season on one page, in plain words. */
export function SeasonStoryView({ story, notes }: { story: SeasonStory; notes: ReaderNote[] | null }) {
  const top = [
    { label: "The question", value: story.question },
    { label: "How it ends", value: story.ending },
    { label: "What happened before", value: story.before },
    { label: "How this world works", value: story.rules },
  ].filter((item) => item.value);
  return (
    <div className="space-y-6 text-sm">
      <dl className="space-y-3">
        {top.map((item) => (
          <div key={item.label}>
            <dt className="text-muted">{item.label}</dt>
            <dd className="text-foreground">{item.value}</dd>
          </div>
        ))}
      </dl>

      <section>
        <h3 className="mb-2 text-base font-semibold text-foreground">Episodes</h3>
        <ol className="divide-y divide-border">
          {story.episodes.map((episode, index) => (
            <li key={index} className="py-3 first:pt-0">
              <p className="font-medium text-foreground">
                {index + 1}. {episode.title}
              </p>
              <p className="mt-1 text-foreground">{episode.logline}</p>
              <Facts
                items={[
                  ["Because", episode.because],
                  ["Choice", episode.choice],
                  ["Turn", episode.turn],
                  ["Leaves us", episode.leaves],
                ]}
              />
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h3 className="mb-2 text-base font-semibold text-foreground">People</h3>
        <ul className="grid gap-3 sm:grid-cols-2">
          {story.people.map((person, index) => (
            <li key={index} className="rounded-lg border border-border p-3">
              <p className="font-medium text-foreground">{person.name}</p>
              <p className="text-muted">{person.who}</p>
              <Facts
                items={[
                  ["Wants", person.wants],
                  ["Needs", person.needs],
                  ["Fears", person.fears],
                  ["Hides", person.hides],
                  ["Thinks they're right", person.believes],
                  ["Talks", person.talks],
                ]}
              />
            </li>
          ))}
        </ul>
      </section>

      {story.payoffs.length ? (
        <List
          title="Planted early, matters later"
          items={story.payoffs.map((item) => `${item.what} (episode ${item.planted}, then episode ${item.paid})`)}
        />
      ) : null}
      {story.checks.length ? <List title="Check these facts" items={story.checks} /> : null}
      {notes?.length ? (
        <List
          title="What the readers fixed"
          items={notes.map((note) => `${READER_LABELS[note.reader]}: ${note.problem} ${note.fix}`)}
        />
      ) : null}
    </div>
  );
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="mt-2 space-y-1">
      {items
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt className="inline text-muted">{label}: </dt>
            <dd className="inline text-foreground">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <section>
      <h3 className="mb-2 text-base font-semibold text-foreground">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 text-muted">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

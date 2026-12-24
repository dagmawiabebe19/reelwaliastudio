"use client";

import { useState, useTransition } from "react";
import { changeLessonAction } from "@/app/(app)/lessons/actions";
import { Button } from "@/components/ui/Button";

type Change = Parameters<typeof changeLessonAction>[0]["change"];

export function LessonRow({ id, rule, about, active }: { id: string; rule: string; about: string; active: boolean }) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [text, setText] = useState(rule);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const change = (next: Change) =>
    start(async () => {
      const result = await changeLessonAction({ lessonId: id, change: next });
      setError("error" in result ? (result.error ?? "The lesson could not be changed.") : null);
      if (!("error" in result)) setMode("view");
    });

  return (
    <li className="space-y-2 p-4">
      {mode === "edit" ? (
        <textarea
          aria-label="Lesson"
          className="studio-input w-full"
          rows={3}
          maxLength={300}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      ) : (
        <p className={`text-sm ${active ? "text-foreground" : "text-muted line-through"}`}>{rule}</p>
      )}
      <p className="text-xs text-muted">
        {about}
        {active ? "" : " · off"}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {mode === "view" ? (
          <>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setText(rule);
                setMode("edit");
              }}
            >
              Edit
            </Button>
            <Button variant="secondary" disabled={pending} onClick={() => change(active ? "off" : "on")}>
              {active ? "Turn off" : "Turn on"}
            </Button>
            <Button variant="ghost" disabled={pending} onClick={() => setMode("delete")}>
              Delete
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              disabled={pending || (mode === "edit" && !text.trim())}
              onClick={() => change(mode === "edit" ? { rule: text } : "delete")}
            >
              {mode === "edit" ? "Save" : "Delete this lesson"}
            </Button>
            <Button variant="ghost" disabled={pending} onClick={() => setMode("view")}>
              Cancel
            </Button>
          </>
        )}
        {error ? (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        ) : null}
      </div>
    </li>
  );
}

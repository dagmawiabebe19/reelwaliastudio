"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import {
  bindMentionAction,
  updateSceneAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/actions";
import { bindSheetAction } from "@/app/(app)/series/[id]/production-actions";
import { SceneReferencesPanel } from "@/components/series/storyboard/SceneReferencesPanel";
import type { MentionSheet } from "@/lib/production/types";
import type { ResolvedReference } from "@/lib/production/types";

export type MentionIngredient = {
  id: string;
  ref_tag: string;
  name: string;
  generation_status?: string | null;
};

export type ScenePromptEditorHandle = {
  insertIngredient: (ingredient: MentionIngredient) => void;
  insertSheet: (sheet: MentionSheet) => void;
  /** Saves unsaved text. Returns false if it could not be saved. */
  save: () => Promise<boolean>;
};

interface ScenePromptEditorProps {
  sceneId: string;
  episodeId: string;
  seriesId: string;
  initialPrompt: string;
  ingredients: MentionIngredient[];
  sheets: MentionSheet[];
  resolvedReferences: ResolvedReference[];
  onPromptChange?: (prompt: string) => void;
}

export const ScenePromptEditor = forwardRef<ScenePromptEditorHandle, ScenePromptEditorProps>(
  function ScenePromptEditor(
    {
      sceneId,
      episodeId,
      seriesId,
      initialPrompt,
      ingredients,
      sheets,
      resolvedReferences,
      onPromptChange,
    },
    ref,
  ) {
    const router = useRouter();
    const [prompt, setPrompt] = useState(initialPrompt);
    const [showPicker, setShowPicker] = useState(false);
    const [filter, setFilter] = useState("");
    const [pending, startTransition] = useTransition();
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    const promptRef = useRef(prompt);
    promptRef.current = prompt;
    const savedPromptRef = useRef(initialPrompt);

    // Take new text from the server, but never over words still being typed.
    useEffect(() => {
      if (promptRef.current === savedPromptRef.current) setPrompt(initialPrompt);
      savedPromptRef.current = initialPrompt;
    }, [initialPrompt]);

    useEffect(() => {
      onPromptChange?.(prompt);
    }, [prompt, onPromptChange]);

    const readySheets = sheets.filter((s) => s.status === "ready");
    const readyIngredients = ingredients.filter(
      (i) => !i.generation_status || i.generation_status === "ready",
    );
    const filteredSheets = readySheets.filter(
      (s) =>
        s.label.toLowerCase().includes(filter.toLowerCase()) ||
        s.character_name.toLowerCase().includes(filter.toLowerCase()),
    );
    const filteredIngredients = readyIngredients.filter(
      (i) =>
        i.ref_tag.toLowerCase().includes(filter.toLowerCase()) ||
        i.name.toLowerCase().includes(filter.toLowerCase()),
    );

    function insertToken(token: string): string {
      const textarea = textareaRef.current;
      if (!textarea) {
        const spacer = prompt && !prompt.endsWith(" ") && !prompt.endsWith("\n") ? " " : "";
        return `${prompt}${spacer}${token}`;
      }

      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const before = prompt.slice(0, start);
      const after = prompt.slice(end);
      const spacer = before && !before.endsWith(" ") && !before.endsWith("\n") ? " " : "";
      const next = `${before}${spacer}${token}${after}`;

      const cursor = before.length + spacer.length + token.length;
      requestAnimationFrame(() => {
        textarea.focus();
        textarea.setSelectionRange(cursor, cursor);
      });

      return next;
    }

    function applyPrompt(next: string, persist: () => Promise<void>) {
      setPrompt(next);
      setShowPicker(false);
      startTransition(async () => {
        await persist();
        router.refresh();
      });
      textareaRef.current?.focus();
    }

    function selectSheet(sheet: MentionSheet) {
      const next = prompt.endsWith("@")
        ? prompt.replace(/@$/, `@sheet:${sheet.label} `)
        : insertToken(`@sheet:${sheet.label} `);

      applyPrompt(next, async () => {
        await bindSheetAction(sceneId, sheet.id, seriesId, episodeId);
        await persistPrompt(next);
      });
    }

    function selectMention(ingredient: MentionIngredient) {
      const next = prompt.endsWith("@")
        ? prompt.replace(/@$/, `${ingredient.ref_tag} `)
        : insertToken(`${ingredient.ref_tag} `);

      applyPrompt(next, async () => {
        const bindResult = await bindMentionAction(sceneId, ingredient.id, episodeId, seriesId);
        if (bindResult.error) {
          alert(bindResult.error);
          return;
        }
        await persistPrompt(next);
      });
    }

    useImperativeHandle(ref, () => ({
      insertIngredient: selectMention,
      insertSheet: selectSheet,
      save: savePrompt,
    }));

    function handleChange(value: string) {
      setPrompt(value);
      if (value.endsWith("@")) {
        setShowPicker(true);
        setFilter("");
      }
    }

    async function persistPrompt(next: string): Promise<boolean> {
      const result = await updateSceneAction(sceneId, episodeId, seriesId, { prompt: next });
      if (result.error) {
        alert(result.error);
        return false;
      }
      savedPromptRef.current = next;
      return true;
    }

    async function savePrompt(): Promise<boolean> {
      const next = promptRef.current;
      if (next === savedPromptRef.current) return true;
      return persistPrompt(next);
    }

    return (
      <div
        className="space-y-2"
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return;
          setShowPicker(false);
          startTransition(async () => {
            await savePrompt();
          });
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <SceneReferencesPanel resolvedReferences={resolvedReferences} />
          <button
            type="button"
            onClick={() => {
              setFilter("");
              setShowPicker((open) => !open);
            }}
            aria-expanded={showPicker}
            className="focus-ring inline-flex min-h-9 items-center gap-1 rounded-md border border-dashed border-border px-2.5 text-xs text-muted hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Add character or place
          </button>
        </div>

        <div className="relative">
            <textarea
              ref={textareaRef}
              value={prompt}
              onChange={(e) => handleChange(e.target.value)}
              rows={7}
              aria-label="What happens in this shot"
              placeholder="What happens in this shot?"
              className="studio-prompt-editor block w-full px-3 py-2.5 focus-ring"
            />
            <p className="mt-1 h-4 text-xs text-muted" aria-live="polite">
              {pending ? "Saving…" : prompt === initialPrompt ? "" : "Saves when you click away"}
            </p>
            {showPicker ? (
              <div className="absolute left-0 top-0 z-20 max-h-56 w-full overflow-y-auto rounded-md border border-border bg-surface-elevated shadow-lg">
                <input
                  autoFocus
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setShowPicker(false);
                      textareaRef.current?.focus();
                    }
                  }}
                  placeholder="Search characters and places"
                  aria-label="Search characters and places"
                  className="w-full border-b border-border bg-transparent px-3 py-2 text-sm focus:outline-none"
                />
                {filteredSheets.length > 0 ? (
                  <p className="px-3 pt-2 text-xs text-muted">Characters</p>
                ) : null}
                {filteredSheets.map((sheet) => (
                  <button
                    key={sheet.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectSheet(sheet)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-accent-muted/20"
                  >
                    <span>
                      {sheet.character_name}
                      {sheet.costume_name ? ` · ${sheet.costume_name}` : ""} — {sheet.label}
                    </span>
                  </button>
                ))}
                {filteredIngredients.length > 0 ? (
                  <p className="px-3 pt-2 text-xs text-muted">Places, outfits and props</p>
                ) : null}
                {filteredIngredients.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectMention(item)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-accent-muted/20"
                  >
                    <span>{item.name}</span>
                  </button>
                ))}
                {!filteredSheets.length && !filteredIngredients.length ? (
                  <p className="px-3 py-3 text-sm text-muted">
                    Nothing ready to use. Add characters and places on the series page.
                  </p>
                ) : null}
              </div>
            ) : null}
        </div>
      </div>
    );
  },
);

"use client";

import type { VideoModelOption } from "@/lib/ai/video/catalog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clapperboard } from "lucide-react";
import { CopilotContextRegistrar } from "@/components/copilot/CopilotContextRegistrar";
import { EmptyState } from "@/components/ui/EmptyState";
import { OnboardingGuide } from "@/components/onboarding/OnboardingGuide";
import { GenerationPanel } from "@/components/series/generation/GenerationPanel";
import { MakeEpisodePanel } from "@/components/series/make/MakeEpisodePanel";
import { TakesStrip, type TakeCardData } from "@/components/series/generation/TakesStrip";
import { StudioIngredientsPanel } from "@/components/series/studio/StudioIngredientsPanel";
import { ShotHeader } from "@/components/series/storyboard/ShotHeader";
import {
  ScenePromptEditor,
  type ScenePromptEditorHandle,
} from "@/components/series/storyboard/ScenePromptEditor";
import { SceneRail } from "@/components/series/storyboard/SceneRail";
import type { ChatMessageData } from "@/components/series/copilot/CopilotPane";
import type { MentionIngredient } from "@/components/series/storyboard/ScenePromptEditor";
import type { MentionSheet } from "@/lib/production/types";
import type { CharacterSheetCardData, IngredientCardData, ResolvedReference } from "@/lib/production/types";
import type { Orientation, Episode } from "@/lib/db/types";
import type { SceneWithBindings } from "@/lib/storyboard/constants";
import { scenesForBucket } from "@/lib/storyboard/episode-buckets";
import { effectiveOrientation } from "@/lib/storyboard/orientation";
import { pollEpisodeTakesAction } from "@/app/(app)/series/[id]/episodes/[episodeId]/studio-poll-actions";
import { useStatusPoll } from "@/hooks/useStatusPoll";
import {
  isInFlightGenerationStatus,
  statusFingerprint,
} from "@/lib/generation/in-flight-status";
import { noteStudioRender } from "@/lib/debug/studio-render-count";

interface StudioShellProps {
  seriesId: string;
  episodeId: string;
  episodeTitle: string;
  episodes: Episode[];
  seriesTitle: string;
  defaultOrientation: Orientation;
  briefMarkdown: string;
  seriesMemoryMarkdown?: string;
  scenes: SceneWithBindings[];
  ingredients: MentionIngredient[];
  sheets: MentionSheet[];
  characterSheets: Array<{
    id: string;
    name: string;
    character_id: string;
    character_name: string;
    costume_name: string | null;
    status: string;
    episode_ids: string[];
  }>;
  videoModels: VideoModelOption[];
  takesByScene: Record<string, TakeCardData[]>;
  chatMessages: ChatMessageData[];
  showIngredients: boolean;
  onCloseIngredients: () => void;
  onShowIngredients: () => void;
  libraryIngredients: IngredientCardData[];
  costumesByCharacter: Record<string, IngredientCardData[]>;
  sheetsByCharacter: Record<string, CharacterSheetCardData[]>;
  showOnboardingSegments?: boolean;
}

function flattenTakeFingerprint(takesByScene: Record<string, TakeCardData[]>): string {
  const rows: Array<{ id: string; status: string }> = [];
  for (const takes of Object.values(takesByScene)) {
    for (const take of takes) {
      rows.push({ id: take.id, status: take.status });
    }
  }
  return statusFingerprint(rows);
}

function hasInFlightTakes(takesByScene: Record<string, TakeCardData[]>): boolean {
  return Object.values(takesByScene).some((takes) =>
    takes.some((take) => isInFlightGenerationStatus(take.status)),
  );
}

export function StudioShell({
  seriesId,
  episodeId,
  episodeTitle,
  episodes,
  seriesTitle,
  defaultOrientation,
  briefMarkdown,
  seriesMemoryMarkdown,
  scenes,
  ingredients,
  sheets,
  characterSheets,
  videoModels,
  takesByScene: takesBySceneProp,
  chatMessages,
  showIngredients,
  onCloseIngredients,
  onShowIngredients,
  libraryIngredients,
  costumesByCharacter,
  sheetsByCharacter,
  showOnboardingSegments = false,
}: StudioShellProps) {
  noteStudioRender("StudioShell");
  // `scenes` holds every shot in the series, so start on one from this episode.
  const defaultSceneId = useMemo(
    () =>
      scenesForBucket(scenes, { id: episodeId, type: "episode", episodeId, label: "" })[0]?.id ??
      scenes.find((scene) => scene.episode_id === episodeId && scene.status !== "archived")?.id ??
      null,
    [scenes, episodeId],
  );
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(defaultSceneId);
  const [pickedTakeId, setPickedTakeId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState("");
  const [takesByScene, setTakesByScene] = useState(takesBySceneProp);
  const promptEditorRef = useRef<ScenePromptEditorHandle>(null);
  const takesFingerprintRef = useRef(flattenTakeFingerprint(takesBySceneProp));

  const sceneIdsKey = useMemo(() => scenes.map((s) => s.id).join(","), [scenes]);

  useEffect(() => {
    setTakesByScene(takesBySceneProp);
    takesFingerprintRef.current = flattenTakeFingerprint(takesBySceneProp);
  }, [takesBySceneProp]);

  const selectedScene = scenes.find((s) => s.id === selectedSceneId) ?? null;
  const sceneOrientation = selectedScene
    ? effectiveOrientation(selectedScene.orientation, defaultOrientation)
    : defaultOrientation;
  const sceneTakes = selectedScene ? (takesByScene[selectedScene.id] ?? []) : [];
  const activeTake = sceneTakes.find((take) => take.id === pickedTakeId) ?? sceneTakes[sceneTakes.length - 1] ?? null;

  const selectedPrompt = selectedScene?.prompt ?? "";
  useEffect(() => {
    setPromptDraft(selectedPrompt);
  }, [selectedSceneId, selectedPrompt]);

  // Show the newest take for a new shot, or when a take is added or removed.
  useEffect(() => {
    setPickedTakeId(null);
  }, [selectedSceneId, sceneTakes.length]);

  useEffect(() => {
    if (!selectedSceneId || !sceneIdsKey.split(",").includes(selectedSceneId)) {
      setSelectedSceneId(defaultSceneId);
    }
  }, [sceneIdsKey, selectedSceneId, defaultSceneId]);

  const makeKey = useMemo(
    () =>
      scenes
        .filter((scene) => scene.episode_id === episodeId)
        .map(
          (scene) =>
            `${scene.id}:${scene.updated_at}:${(takesByScene[scene.id] ?? [])
              .map((take) => `${take.id}${take.status}${take.starred}`)
              .join()}`,
        )
        .join("|"),
    [scenes, takesByScene, episodeId],
  );
  const takesInFlight = hasInFlightTakes(takesByScene);

  const pollTakes = useCallback(async () => {
    const sceneIds = sceneIdsKey ? sceneIdsKey.split(",").filter(Boolean) : [];
    if (!sceneIds.length) return "stop" as const;

    const result = await pollEpisodeTakesAction({ seriesId, episodeId, sceneIds });
    if ("error" in result && result.error) {
      return "continue" as const;
    }
    if (!("takesByScene" in result) || !result.takesByScene) {
      return "continue" as const;
    }

    const next = result.takesByScene as Record<string, TakeCardData[]>;
    const nextFp = flattenTakeFingerprint(next);
    const prevFp = takesFingerprintRef.current;
    const stillInFlight = hasInFlightTakes(next);

    if (nextFp === prevFp) {
      return stillInFlight ? ("continue" as const) : ("stop" as const);
    }

    takesFingerprintRef.current = nextFp;
    setTakesByScene(next);
    return "transition" as const;
  }, [episodeId, sceneIdsKey, seriesId]);

  useStatusPoll({
    active: takesInFlight,
    intervalMs: 3000,
    onPoll: pollTakes,
    refreshOnTransition: true,
    maxStagnantTicks: 40,
  });

  const sceneIndex = selectedScene ? scenes.findIndex((s) => s.id === selectedScene.id) + 1 : null;
  const activeTakeSummary = activeTake
    ? `Take #${activeTake.take_number} — ${activeTake.status}${activeTake.error_message ? ` (${activeTake.error_message})` : ""}`
    : undefined;

  const copilotRegistration = useMemo(
    () => ({
      scopeType: "episode" as const,
      scopeId: episodeId,
      context: {
        seriesId,
        episodeId,
        sceneId: selectedSceneId ?? undefined,
        seriesTitle,
        defaultOrientation,
        briefMarkdown,
        seriesMemoryMarkdown,
        scenes: scenes.map((s) => ({
          id: s.id,
          title: s.title,
          prompt: s.prompt,
          act_label: s.act_label,
          shot_intent: s.shot_intent,
        })),
        ingredients: ingredients.map((i) => ({
          id: i.id,
          ref_tag: i.ref_tag,
          name: i.name,
          kind: "character",
        })),
        characterSheets,
        workspace: {
          view: "episode-studio",
          viewLabel: selectedScene
            ? `Episode · Scene ${sceneIndex}: ${selectedScene.title}`
            : `Episode · ${episodeTitle}`,
          episodeTitle,
          sceneTitle: selectedScene?.title,
          scenePrompt: selectedScene?.prompt,
          sceneActLabel: selectedScene?.act_label,
          activeTakeSummary,
        },
      },
      ingredients,
      initialMessages: chatMessages,
    }),
    [
      seriesId,
      episodeId,
      episodeTitle,
      seriesTitle,
      defaultOrientation,
      briefMarkdown,
      seriesMemoryMarkdown,
      scenes,
      ingredients,
      characterSheets,
      chatMessages,
      selectedSceneId,
      selectedScene?.title,
      selectedScene?.prompt,
      selectedScene?.act_label,
      sceneIndex,
      activeTakeSummary,
    ],
  );

  const resolvedReferences = (selectedScene?.displayReferences ??
    selectedScene?.resolved_references ??
    []) as ResolvedReference[];

  return (
    <>
      <CopilotContextRegistrar registration={copilotRegistration} />
      <div className="studio-editing-bay @container relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <MakeEpisodePanel
          episodeId={episodeId}
          seriesId={seriesId}
          orientation={defaultOrientation}
          refreshKey={makeKey}
          onShowCast={onShowIngredients}
        />
        <div className="relative z-20 shrink-0 border-b border-border px-4 pb-2 pt-3">
          <SceneRail
            seriesId={seriesId}
            episodeId={episodeId}
            episodes={episodes}
            defaultOrientation={defaultOrientation}
            scenes={scenes}
            selectedSceneId={selectedSceneId}
            onSelectScene={setSelectedSceneId}
            takesByScene={takesByScene}
          />
        </div>

        {showIngredients ? (
          <div className="absolute inset-y-0 left-0 z-30 flex w-[min(100%,20rem)] flex-col bg-surface shadow-2xl">
            <StudioIngredientsPanel
              seriesId={seriesId}
              ingredients={libraryIngredients}
              costumesByCharacter={costumesByCharacter}
              sheetsByCharacter={sheetsByCharacter}
              mentionSheets={sheets}
              prompt={promptDraft}
              boundIngredientIds={
                selectedScene?.scene_ingredients.map((b) => b.ingredient_id) ?? []
              }
              boundSheetIds={
                (selectedScene?.scene_character_sheets ?? []).map(
                  (b) => b.character_sheet_id,
                )
              }
              hasActiveScene={Boolean(selectedScene)}
              onInsertIngredient={(ingredient) =>
                promptEditorRef.current?.insertIngredient(ingredient)
              }
              onInsertSheet={(sheet) => promptEditorRef.current?.insertSheet(sheet)}
              onClose={onCloseIngredients}
            />
          </div>
        ) : null}

        {selectedScene ? (
          <div className="min-h-0 flex-1 overflow-y-auto @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] @3xl:overflow-hidden">
            <section
              aria-label="Video"
              className={`p-4 @3xl:h-auto @3xl:min-h-0 ${sceneTakes.length ? "h-[52dvh]" : "h-44"}`}
            >
              <TakesStrip
                sceneId={selectedScene.id}
                seriesId={seriesId}
                episodeId={episodeId}
                sceneTitle={selectedScene.title}
                orientation={sceneOrientation}
                takes={sceneTakes}
                activeTake={activeTake}
                onSelectTake={setPickedTakeId}
              />
            </section>

            <section
              key={selectedScene.id}
              aria-label="Shot"
              className="space-y-3 p-4 @3xl:min-h-0 @3xl:overflow-y-auto @3xl:border-l @3xl:border-border"
            >
              <ShotHeader
                scene={selectedScene}
                seriesId={seriesId}
                onRemoved={() => setSelectedSceneId(null)}
              />
              <ScenePromptEditor
                ref={promptEditorRef}
                sceneId={selectedScene.id}
                episodeId={episodeId}
                seriesId={seriesId}
                initialPrompt={selectedPrompt}
                ingredients={ingredients}
                sheets={sheets}
                resolvedReferences={resolvedReferences}
                onPromptChange={setPromptDraft}
              />
              <GenerationPanel
                sceneId={selectedScene.id}
                seriesId={seriesId}
                episodeId={episodeId}
                videoModels={videoModels}
                videoModelId={selectedScene.video_model}
                scenePrompt={selectedScene.prompt}
                shotIntent={selectedScene.shot_intent}
                audioMode={selectedScene.audio_mode}
                durationSeconds={selectedScene.duration_seconds}
                orientation={selectedScene.orientation}
                defaultOrientation={defaultOrientation}
                resolvedReferences={resolvedReferences}
                onBeforeGenerate={async () => (await promptEditorRef.current?.save()) ?? true}
              />
            </section>
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {showOnboardingSegments ? <OnboardingGuide phase="studio-segments" /> : null}
            <EmptyState
              variant="inline"
              icon={Clapperboard}
              title="No shots yet"
              description="Add a shot, or ask the co-pilot to plan this episode."
              className="py-16"
            />
          </div>
        )}
      </div>
    </>
  );
}

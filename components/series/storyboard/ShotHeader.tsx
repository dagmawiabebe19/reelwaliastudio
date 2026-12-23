"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, RotateCcw } from "lucide-react";
import {
  archiveSceneAction,
  unarchiveSceneAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/actions";
import {
  deleteSceneAction,
  getSceneDeletePreviewAction,
} from "@/app/(app)/series/[id]/delete-actions";
import { DeleteConfirmButton } from "@/components/ui/DeleteConfirmButton";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import type { SceneWithBindings } from "@/lib/storyboard/constants";

export function ShotHeader({
  scene,
  seriesId,
  onRemoved,
}: {
  scene: SceneWithBindings;
  seriesId: string;
  onRemoved: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const archived = scene.status === "archived";
  const Icon = archived ? RotateCcw : Archive;

  function toggleArchive() {
    startTransition(async () => {
      const action = archived ? unarchiveSceneAction : archiveSceneAction;
      const result = await action(scene.id, scene.episode_id, seriesId);
      if (result.error) {
        alert(result.error);
        return;
      }
      if (!archived) onRemoved();
      router.refresh();
    });
  }

  return (
    <div className="flex items-start justify-between gap-2">
      <h1 className="min-w-0 text-lg font-semibold leading-snug text-foreground">{scene.title}</h1>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={toggleArchive}
          disabled={pending}
          className="focus-ring studio-icon-btn !border-transparent !bg-transparent"
          aria-label={archived ? "Restore shot" : "Archive shot"}
          title={archived ? "Restore shot" : "Archive shot"}
        >
          <Icon className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
        </button>
        <DeleteConfirmButton
          ariaLabel="Delete shot"
          className="!border-transparent !bg-transparent"
          fetchPreview={() => getSceneDeletePreviewAction(scene.id, scene.episode_id, seriesId)}
          onDelete={() => deleteSceneAction(scene.id, seriesId)}
          onSuccess={() => {
            onRemoved();
            router.refresh();
          }}
        />
      </div>
    </div>
  );
}

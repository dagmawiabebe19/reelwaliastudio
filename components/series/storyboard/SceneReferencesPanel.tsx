"use client";

import { useState } from "react";
import { Lightbox, LightboxImageButton, useLightbox } from "@/components/ui/Lightbox";
import type { ResolvedReference } from "@/lib/production/types";

interface SceneReferencesPanelProps {
  resolvedReferences: ResolvedReference[];
}

function RefThumb({
  url,
  label,
  onOpenGallery,
}: {
  url: string;
  label: string;
  onOpenGallery: ReturnType<typeof useLightbox>["openGallery"];
}) {
  const [broken, setBroken] = useState(false);

  if (broken) {
    return (
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-background text-[8px] uppercase text-muted"
        title={label}
      >
        —
      </span>
    );
  }

  return (
    <LightboxImageButton
      src={url}
      alt={label}
      caption={label}
      onOpenGallery={onOpenGallery}
      className="h-7 w-7 shrink-0 rounded-sm"
      imageClassName="h-7 w-7 rounded-sm object-cover"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={label}
        className="h-7 w-7 rounded-sm object-cover"
        onError={() => setBroken(true)}
        draggable={false}
      />
    </LightboxImageButton>
  );
}

function RefPlaceholder({ type, label }: { type: string; label: string }) {
  return (
    <span
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-dashed border-border bg-background text-[8px] uppercase text-muted"
      title={label}
    >
      {type === "voice" ? "VO" : type.slice(0, 3)}
    </span>
  );
}

/** Small chips for the characters and places this shot uses. */
export function SceneReferencesPanel({ resolvedReferences }: SceneReferencesPanelProps) {
  const lightbox = useLightbox();

  return (
    <>
      {resolvedReferences.map((ref) => {
        const thumbUrl = ref.assetUrls[0] ?? null;
        return (
          <div key={`${ref.type}-${ref.id}`} className="studio-ref-chip" title={ref.label}>
            {thumbUrl ? (
              <RefThumb url={thumbUrl} label={ref.label} onOpenGallery={lightbox.openGallery} />
            ) : (
              <RefPlaceholder type={ref.type} label={ref.label} />
            )}
            <span className="max-w-[7rem] truncate">{ref.label}</span>
          </div>
        );
      })}
      <Lightbox state={lightbox.state} onClose={lightbox.close} />
    </>
  );
}

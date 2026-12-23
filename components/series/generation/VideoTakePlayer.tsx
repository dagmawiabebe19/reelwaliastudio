interface VideoTakePlayerProps {
  src: string;
  hasAudio?: boolean;
}

export function VideoTakePlayer({ src, hasAudio = false }: VideoTakePlayerProps) {
  return (
    <video
      src={src}
      controls
      muted={!hasAudio}
      playsInline
      className="h-full w-full bg-black object-contain"
    />
  );
}

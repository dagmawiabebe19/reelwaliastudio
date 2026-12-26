/**
 * Keeps people where they were from one shot to the next. Pure rules: no network, no database.
 * Both facts are plain lines in the shot's own text, so the user can read and change them.
 */
export const CONTINUES_LINE = "Continues from the shot before.";
const CONTINUES = /^[ \t]*continues (?:straight |directly )?from the (?:shot before|last shot|previous shot)\b.*$/im;
const BLOCKING = /^[ \t]*blocking:[ \t]*(\S.*)$/im;

export const continuesShot = (prompt: string | null | undefined) => CONTINUES.test(prompt ?? "");
export const blockingOf = (prompt: string) => prompt.match(BLOCKING)?.[1].trim() ?? "";
export const withoutBlocking = (prompt: string) =>
  prompt.replace(CONTINUES, "").replace(BLOCKING, "").replace(/\n{2,}/g, "\n").trim();

/** Put the two lines at the end of a shot's text, replacing any that are there. */
export function writeBlocking(prompt: string, blocking: string, continues: boolean): string {
  return [
    withoutBlocking(prompt),
    blocking ? `Blocking: ${blocking.replace(/^blocking:\s*/i, "").replace(/\s+/g, " ").trim()}` : "",
    continues ? CONTINUES_LINE : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The shot this one carries on from. `frame` is filled in once that clip is finished. */
export type FollowsShot = {
  sceneId: string;
  frame?: { bucket: string; storagePath: string };
  tries?: number;
};

/** A shot waiting for the one before it. Far enough away that only linkShots can let it go. */
export const HELD_UNTIL = "9999-12-31T00:00:00.000Z";

type Clip = { id: string; status: string; starred?: boolean | null; take_number?: number | null };
type Item = { sceneId: string; takeId: string | null; settled?: boolean };

/** What a waiting shot should do now. `item` is the shot before it, when the same run is making it. */
export function linkStep(
  item: Item | undefined,
  clips: Clip[],
  busy: Set<string>,
): { do: "wait" } | { do: "use"; takeId: string } | { do: "stop" } | { do: "alone" } {
  if (item) {
    // Its quality check may still ask for a new version, so a finished clip is not enough.
    if (!item.settled) return { do: "wait" };
    const clip = clips.find((take) => take.id === item.takeId && take.status === "ready");
    return clip ? { do: "use", takeId: clip.id } : { do: "stop" };
  }
  if (clips.some((take) => take.status === "pending" && busy.has(take.id))) return { do: "wait" };
  const ready = clips
    .filter((take) => take.status === "ready")
    .sort((a, b) => Number(b.take_number ?? 0) - Number(a.take_number ?? 0));
  const clip = ready.find((take) => take.starred) ?? ready[0];
  return clip ? { do: "use", takeId: clip.id } : { do: "alone" };
}

/** Writes each frame of the last second over the one before, so the very last frame is what stays. */
export const lastFrameArgs = (file: string, output: string) => [
  "-y", "-sseof", "-1", "-i", file, "-an", "-update", "1", "-q:v", "2", output,
];

/** Told to the video model with the picture. */
export const startFrom = (image: number) =>
  ` Image ${image} is the last frame of the shot just before, and this shot starts at that moment. Everyone in it keeps the same place in the room, the same side of the frame, the same pose, facing, clothes, hair and light. The camera may change its angle or distance but stays on the same side of them, and people move only when this shot says so. Use it for positions, not as a picture to show again.`;

/** Added to the clip checker when the shot before is known. */
export const BLOCKING_CHECK = `

This shot carries straight on from the one before it. You also see the last frame of that shot. Compare it with the first frame of this clip. It is serious when people who are in both have clearly jumped: swapped sides, standing instead of sitting, a different part of the room, or different clothes. A new camera angle or distance is not a jump, and neither is someone the shot text brings in, sends out or moves. If it is serious, fix must say where each person has to be at the start.`;

/** For the writer. Shared by episodes, ads and the co-pilot. */
export const BLOCKING_WRITING = `Blocking and continuity
- blocking: for every shot with people, one plain line under 300 characters: where each person is at the START (left, right, foreground, background), sitting, standing or lying, which way they face, how far apart, what they hold, and which side the camera stays on. If anyone moves, end with where they are at the END. No blocking lines inside the prompt itself.
- continues: true when the shot carries straight on from the one before, with no time passing. Then its starting positions must be exactly the ending positions of the shot before: same sides, same pose, same things in hand. False for the first shot, after a time jump, or in a new scene.
- When a shot has several camera angles, the positions hold in every angle. The camera never crosses to the other side of two people. Nobody swaps sides, sits, stands or changes place unless the prompt shows them doing it.`;

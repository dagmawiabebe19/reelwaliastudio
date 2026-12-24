/** Pure rules for telling a new version of a scene from a new scene. No network, no database. */

const EPISODE_PREFIX = /^\s*ep(?:isode)?[\s_.-]*\d+\s*[:.\-–—|]\s*/i;
const VERSION =
  "(?:v(?:ersion)?[\\s.]*\\d+|(?:new|updated|revised|fixed|final) version|new|updated|revised|fixed|remake|redo|copy|take \\d+)";
// The word has to be set apart: "Rooftop (new)" is a version, "Something New" is a title.
const VERSION_ENDING = new RegExp(
  `\\s*[([]\\s*${VERSION}\\s*[)\\]]\\s*$|\\s*[:,–—-]\\s*${VERSION}\\s*$|\\s+v\\d+\\s*$`,
  "i",
);
const plain = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Scene titles never carry the episode number. */
export function cleanSceneTitle(title: string): string {
  return title.replace(EPISODE_PREFIX, "").trim() || title.trim();
}

/** The same for "Wine in the Face", "EP_01: Wine in the Face" and "Wine in the Face (v2)". */
export function sceneKey(title: string): string {
  return plain(title.replace(EPISODE_PREFIX, "").replace(VERSION_ENDING, "")) || plain(title);
}

type Scene = { id: string; title: string; created_at: string };
type Take = { scene_id: string; status: string; created_at: string };

/**
 * An episode uses one version of each scene: the one worked on last. Scenes are only
 * grouped when a title is marked as a version, so two real scenes with one name both stay.
 */
export function currentVersions<S extends Scene>(
  scenes: S[],
  takes: Take[],
): { scenes: S[]; replacedBy: Map<string, string> } {
  const groups = new Map<string, S[]>();
  for (const scene of scenes) {
    const key = sceneKey(scene.title);
    groups.set(key, [...(groups.get(key) ?? []), scene]);
  }
  const worked = (scene: S) =>
    Math.max(
      Date.parse(scene.created_at) || 0,
      ...takes
        .filter((take) => take.scene_id === scene.id && take.status !== "failed")
        .map((take) => Date.parse(take.created_at) || 0),
    );
  const replacedBy = new Map<string, string>();
  const place = new Map<string, S>();
  for (const [key, group] of groups) {
    if (!key || group.length < 2 || group.every((scene) => plain(scene.title) === key)) continue;
    const newest = group.reduce((best, scene) => (worked(scene) > worked(best) ? scene : best));
    for (const scene of group) if (scene !== newest) replacedBy.set(scene.id, newest.id);
    // It keeps the scene's first place in the story, even if it was added at the end.
    place.set(group[0].id, newest);
  }
  const moved = new Set([...place.values()].map((scene) => scene.id));
  return {
    scenes: scenes.flatMap((scene) => place.get(scene.id) ?? (moved.has(scene.id) || replacedBy.has(scene.id) ? [] : [scene])),
    replacedBy,
  };
}

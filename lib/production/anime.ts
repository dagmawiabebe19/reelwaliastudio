import { toBible } from "@/lib/episode-plan/series";
import { mentionsName } from "@/lib/production/name-match";
import { DEFAULT_REFERENCE_STYLE } from "@/lib/production/reference-style";

/** Everything that makes a show anime and keeps it that way. Pure code. */

export const isAnimeShow = (show: { bible?: unknown } | null | undefined): boolean => toBible(show?.bible).anime === true;

/** Takes the place of the realistic style in every cast picture. */
export const ANIME_REFERENCE_STYLE =
  "hand-drawn 2D anime, clean confident ink outlines of even weight, two-tone cel shading with hard shadow edges, flat colours, expressive eyes with the same highlights on everyone, natural adult proportions, a fictional person";

/** Opens every anime picture. Also how a finished picture is recognised as one of ours. */
export const ANIME_PICTURE =
  "Finished production art for a premium 2D anime series, drawn by hand. Not a photograph, not a 3D render, not semi-realistic painting.";

/** The medium comes first: it is what stops a video model from sliding into 3D or live action. */
const ANIME_SHOT =
  "Premium hand-drawn 2D anime with clean ink outlines, two-tone cel shading and painted backgrounds, with strong poses, smooth natural movement and drawn effects.";

const ANIME_LOCK = [
  "Keep the drawing style of the reference pictures in every frame: same line weight, same cel shading, same palette, same eyes and proportions. Never photoreal, never live action, never a 3D render, never chibi.",
  "Every person keeps the exact face, skin tone, hair, age and clothes of their reference picture from the first frame to the last. Skin never gets lighter, hair never changes length or texture, adults stay adults.",
  "Mouths move only while that person speaks, in time with the words. Hands have five fingers. Signs, screens and paper stay blank.",
].join(" ");

const LOOK_CHARS = 700;

/** Cut at a sentence or comma, so a description never ends mid-word. */
function brief(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= LOOK_CHARS) return flat.replace(/\.$/, "");
  const cut = flat.slice(0, LOOK_CHARS);
  return cut.slice(0, Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(", "), LOOK_CHARS / 2)).trim();
}

/**
 * The full instruction for one anime clip. Each clip is made alone, so the medium, who everyone is
 * and the drawing rules are repeated in every one. The shot stays near the top: the checks read the start.
 */
export function animeShotPrompt(shot: string, people: Array<{ name: string; look: string }>): string {
  const cast = people
    .filter((person) => person.look.trim() && mentionsName(shot, person.name))
    .map((person) => `${person.name}: ${brief(person.look)}.`);
  return [ANIME_SHOT, shot.trim(), cast.length ? `Who is in it, drawn exactly like this:\n${cast.join("\n")}` : "", ANIME_LOCK]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Turns any cast, place or outfit picture request into one for this show.
 * `anchor` means Image 1 is an earlier picture from the same show, sent for its drawing style only.
 */
export function animePicturePrompt(prompt: string, input: { kind: string; look: string; anchor: boolean }): string {
  const place = input.kind === "location";
  return [
    ANIME_PICTURE,
    input.anchor
      ? place
        ? "Image 1 is another place from the same show. Match only how it is painted: line, brushwork, palette and level of detail. Do not copy the place."
        : "Image 1 is a different character from the same show. Match only how it is drawn: line weight, cel shading, eye style, proportions and colour. Do not copy the face, skin tone, hair, age or clothes."
      : "",
    prompt.replaceAll(DEFAULT_REFERENCE_STYLE, ANIME_REFERENCE_STYLE),
    place
      ? "Painted anime background art: clear shapes, real depth, rich believable detail true to the place, its culture and its time. Add no symbols, crosses or emblems the description does not mention. Signs are blank."
      : "Skin tone, facial features, hair texture and hairstyle follow the description exactly, drawn with care and never lightened or swapped for a default anime face.",
    input.look ? `The show's drawing style${place ? "" : " (its line, shading and colours, not its light or setting)"}: ${input.look}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Added to what the writer and the story editor know about the show. */
export const ANIME_WRITING = `This show is hand-drawn 2D anime. Write and direct for animation:
- look, for a new show: line weight, cel shading, palette, how backgrounds are painted, and light. No lens, film stock, grain or skin texture words.
- Descriptions of people: also give an exact skin tone, eye shape and colour, hair texture and length, and one bold feature or accessory that makes the silhouette easy to recognise. Follow the ethnicity and culture of the story in faces, hair and clothes. Never fall back on default Japanese faces, names, food, streets or school uniforms unless the story is set in Japan. State the adult age in numbers.
- wardrobe: 2 or 3 flat main colours, simple shapes and at most one simple pattern. Fine patterns flicker when animated.
- Tell the story in drawn emotion: held close-ups, eyes, hands, wind in cloth and hair, light changes, symbolic cutaways. Give each shot one strong pose or image people would screenshot.
- One clear action at a time, at most two moving people in the same angle, and a calm background behind a speaking face. Crowds and traffic stay still or far away.
- Save big fast movement for one moment in the episode, and describe it in steps.
- Shots of 10 to 15 seconds hold their drawing best. Avoid 16 to 20.
- No readable signs, letters or phone screens. Show it on a face or have someone say it.`;

/** Changes the realistic clip check into one that knows what good anime looks like. */
export const ANIME_CHECK = `

This show is hand-drawn 2D anime. Also serious:
- the picture turns into live action, a 3D render or a clearly different drawing style from the reference pictures, or changes style between frames
- a person's skin is plainly lighter or darker, their hair has a different colour, length or texture, or they look like a child when their picture shows an adult
Not a problem in anime: held poses, a still background, speed lines, smears on fast movement, simplified faces far away.`;

/** The same for the check of the whole episode. */
export const ANIME_EXEC = `

This show is hand-drawn 2D anime. Under cast, also compare skin tone, hair and age across all shots. Under picture, also note any shot whose line, shading or palette plainly does not belong with the others, or that looks like 3D or live action. Held poses, still backgrounds, smears and speed lines are normal anime. Never note them.`;

/** Anime holds drawings on purpose. Only a stop this long is a fault. */
export const ANIME_HOLD_SECONDS = 5;

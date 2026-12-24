import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import React from "react";
import { ImageResponse } from "next/og";
import { readFont } from "@/lib/artwork/font";
import { ART_SIZE, fitTitle, TITLE_BOX, type ArtKind, type TitleStyle } from "@/lib/artwork/rules";

const STYLES: Record<TitleStyle, { file: string; upper: boolean; spacing: number; lineHeight: number }> = {
  bold: { file: "anton.ttf", upper: true, spacing: 0.01, lineHeight: 1.12 },
  elegant: { file: "playfair.ttf", upper: false, spacing: 0, lineHeight: 1.08 },
  epic: { file: "cinzel.ttf", upper: true, spacing: 0.03, lineHeight: 1.1 },
  modern: { file: "montserrat.ttf", upper: true, spacing: -0.01, lineHeight: 1.02 },
};

const font = (name: string) => readFile(path.join(process.cwd(), "assets/fonts", name));

/** The series title set in real type over the picture, so it is always spelled right. Free. */
export async function drawTitle(input: { kind: ArtKind; art: Buffer; title: string; style: TitleStyle }): Promise<Buffer> {
  const { kind, art } = input;
  const style = STYLES[input.style];
  const { width, height } = ART_SIZE[kind];
  const box = TITLE_BOX[kind];
  const [main, ethiopic] = await Promise.all([font(style.file), font("ethiopic.ttf")]);
  const [mainWidth, ethiopicWidth] = [readFont(main), readFont(ethiopic)];
  const measure = (text: string) =>
    [...text].reduce((sum, letter) => {
      const code = letter.codePointAt(0)!;
      return sum + (mainWidth(code) ?? ethiopicWidth(code) ?? 1) + Math.max(0, style.spacing);
    }, 0);
  const title = style.upper ? input.title.toUpperCase() : input.title;
  // Amharic letters are taller than capitals, so their lines need more room.
  const lineHeight = /\p{Script=Ethiopic}/u.test(title) ? Math.max(style.lineHeight, 1.2) : style.lineHeight;
  const { lines, size } = fitTitle(title, measure, box, lineHeight);
  const poster = kind === "poster";

  const picture = new ImageResponse(
    (
      <div style={{ display: "flex", width, height, position: "relative", backgroundColor: "#000" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" src={`data:image/png;base64,${art.toString("base64")}`} width={width} height={height} style={{ position: "absolute", objectFit: "cover" }} />
        <div
          style={{
            display: "flex",
            position: "absolute",
            left: 0,
            top: 0,
            width,
            height,
            backgroundImage: poster
              ? "linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.62) 18%, rgba(0,0,0,0) 42%)"
              : "linear-gradient(to right, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.5) 28%, rgba(0,0,0,0) 56%)",
          }}
        />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: poster ? "flex-end" : "center",
            alignItems: poster ? "center" : "flex-start",
            position: "absolute",
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
            color: "#fbf7ef",
            fontFamily: "Title, Ethiopic",
            fontSize: size,
            lineHeight,
            letterSpacing: style.spacing * size,
            textShadow: "0 4px 28px rgba(0,0,0,0.65)",
          }}
        >
          {lines.map((line, index) => (
            <div key={index} style={{ display: "flex", whiteSpace: "nowrap" }}>
              {line}
            </div>
          ))}
        </div>
      </div>
    ),
    {
      width,
      height,
      fonts: [
        { name: "Title", data: main },
        { name: "Ethiopic", data: ethiopic },
      ],
    },
  );
  return Buffer.from(await picture.arrayBuffer());
}

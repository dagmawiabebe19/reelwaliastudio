import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import React from "react";
import { ImageResponse } from "next/og";
import { inkFor, type EndCard } from "@/lib/ads/settings";

const font = (name: string) => readFile(path.join(process.cwd(), "assets/fonts", name));

/** Letters shrink as the words get longer, so nothing runs off the card. */
const sizeFor = (text: string, big: number, small: number) =>
  Math.round(Math.max(small, Math.min(big, (big * 18) / Math.max(18, text.length))));

/** The last seconds of an ad, set in real type with the real logo, so it is always spelled right. Free. */
export async function drawEndCard(input: {
  card: Omit<EndCard, "logo">;
  logo: { mediaType: string; data: Buffer } | null;
  width: number;
  height: number;
}): Promise<Buffer> {
  const { card, logo, width, height } = input;
  const [main, ethiopic] = await Promise.all([font("montserrat.ttf"), font("ethiopic.ttf")]);
  const short = Math.min(width, height);
  const ink = inkFor(card.color);
  const text = { display: "flex", justifyContent: "center", textAlign: "center", wordBreak: "break-word" } as const;
  const picture = new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          width,
          height,
          padding: short * 0.1,
          backgroundColor: card.color,
          color: ink,
          fontFamily: "Main, Ethiopic",
        }}
      >
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt=""
            src={`data:${logo.mediaType};base64,${logo.data.toString("base64")}`}
            width={short * 0.5}
            height={short * 0.3}
            style={{ objectFit: "contain" }}
          />
        ) : (
          <div style={{ ...text, width: "100%", fontSize: sizeFor(card.brand, short * 0.13, short * 0.06), lineHeight: 1.2 }}>
            {card.brand}
          </div>
        )}
        {card.line ? (
          <div style={{ ...text, width: "100%", marginTop: short * 0.07, fontSize: sizeFor(card.line, short * 0.075, short * 0.045), lineHeight: 1.3 }}>
            {card.line}
          </div>
        ) : null}
        {card.contact ? (
          <div style={{ ...text, width: "100%", marginTop: short * 0.05, fontSize: sizeFor(card.contact, short * 0.042, short * 0.028), lineHeight: 1.35, opacity: 0.8 }}>
            {card.contact}
          </div>
        ) : null}
      </div>
    ),
    {
      width,
      height,
      fonts: [
        { name: "Main", data: main },
        { name: "Ethiopic", data: ethiopic },
      ],
    },
  );
  return Buffer.from(await picture.arrayBuffer());
}

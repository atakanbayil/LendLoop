"use client";

import { ImageOff } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

export type ToolImage = {
  url: string;
  credit: { author: string; license: string; source: string } | null;
};

/**
 * Fixed 4:3 frame, cropped to fit, loaded lazily. A neutral placeholder stands in
 * when there is no photo or it fails to load. Seed photos show the attribution
 * their license asks for; user photos have none.
 */
export function ToolPhoto({ image, alt }: { image: ToolImage | null | undefined; alt: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = image && failedUrl !== image.url;
  return (
    <figure className="min-w-0">
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-t-xl bg-stone-100">
        {showImage ? (
          // unoptimized: the browser loads the file straight from Convex storage;
          // the Next server never fetches remote images.
          <Image
            src={image.url}
            alt={alt}
            fill
            unoptimized
            loading="lazy"
            sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
            className="object-cover"
            onError={() => setFailedUrl(image.url)}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-stone-500" aria-hidden>
            <ImageOff className="size-8" />
          </div>
        )}
      </div>
      {showImage && image.credit ? (
        // Wraps instead of truncating: CC BY and CC BY-SA need the author and license visible.
        <figcaption className="break-words px-4 pt-1 text-xs text-stone-600">
          Photo:{" "}
          <a className="underline underline-offset-2 hover:text-stone-900" href={image.credit.source} target="_blank" rel="noopener noreferrer">
            {image.credit.author}, {image.credit.license}
          </a>
        </figcaption>
      ) : null}
    </figure>
  );
}

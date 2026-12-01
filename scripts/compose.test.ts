// @vitest-environment node
// Supply chain: every image in the n8n compose file is pinned, and the tunnel,
// which runs with network access to n8n, is pinned to a digest.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const compose = readFileSync(join(root, "n8n", "docker-compose.yml"), "utf8");
const images = [...compose.matchAll(/^\s+image:\s*(\S+)\s*$/gm)].map((m) => m[1]);

describe("n8n/docker-compose.yml", () => {
  test("names its compose project, so another project in a folder called n8n never shares its containers or volume", () => {
    expect(compose).toMatch(/^name: lendloop$/m);
  });

  test("lists the n8n and cloudflared images", () => {
    expect(images.some((image) => image.startsWith("n8nio/n8n:"))).toBe(true);
    expect(images.some((image) => image.startsWith("cloudflare/cloudflared:"))).toBe(true);
  });

  test("every image has an explicit version tag, never latest", () => {
    for (const image of images) {
      expect({ image, versioned: /:\d[\w.-]*(@sha256:[0-9a-f]{64})?$/.test(image) }).toEqual({ image, versioned: true });
    }
  });

  test("cloudflared is pinned to a digest", () => {
    const tunnel = images.find((image) => image.startsWith("cloudflare/cloudflared:"));
    expect(tunnel).toMatch(/@sha256:[0-9a-f]{64}$/);
  });
});

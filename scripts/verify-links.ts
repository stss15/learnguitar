import { librarySeedItems } from "../src/data/librarySeeds.ts";

interface YouTubeOEmbedResponse {
  author_name?: unknown;
  provider_name?: unknown;
  title?: unknown;
  type?: unknown;
}

interface VerificationResult {
  index: number;
  itemTitle: string;
  expectedCreator: string;
  url: string;
  ok: boolean;
  remoteTitle?: string;
  remoteCreator?: string;
  error?: string;
}

const CONCURRENCY = 4;
const REQUEST_TIMEOUT_MS = 12_000;

function normalize(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

async function fetchWithTimeout(url: URL): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyOne(index: number): Promise<VerificationResult> {
  const item = librarySeedItems[index];
  const base = {
    index,
    itemTitle: item.title,
    expectedCreator: item.tutorial.creator,
    url: item.tutorial.url,
  };

  try {
    const storedUrl = new URL(item.tutorial.url);
    if (storedUrl.protocol !== "https:" || !["youtube.com", "www.youtube.com", "youtu.be"].includes(storedUrl.hostname)) {
      return { ...base, ok: false, error: "stored URL is not an HTTPS YouTube destination" };
    }

    const oEmbedUrl = new URL("https://www.youtube.com/oembed");
    oEmbedUrl.searchParams.set("url", item.tutorial.url);
    oEmbedUrl.searchParams.set("format", "json");
    const response = await fetchWithTimeout(oEmbedUrl);
    if (!response.ok) {
      return { ...base, ok: false, error: `oEmbed returned HTTP ${response.status}` };
    }

    const body = (await response.json()) as YouTubeOEmbedResponse;
    const remoteTitle = typeof body.title === "string" ? body.title.trim() : "";
    const remoteCreator = typeof body.author_name === "string" ? body.author_name.trim() : "";
    const provider = typeof body.provider_name === "string" ? body.provider_name.trim() : "";
    if (!remoteTitle || !remoteCreator) {
      return { ...base, ok: false, remoteTitle, remoteCreator, error: "oEmbed metadata is incomplete" };
    }
    if (normalize(provider) !== "youtube") {
      return { ...base, ok: false, remoteTitle, remoteCreator, error: `unexpected provider: ${provider || "missing"}` };
    }
    if (normalize(remoteCreator) !== normalize(item.tutorial.creator)) {
      return {
        ...base,
        ok: false,
        remoteTitle,
        remoteCreator,
        error: `creator mismatch; expected ${item.tutorial.creator}`,
      };
    }
    return { ...base, ok: true, remoteTitle, remoteCreator };
  } catch (error) {
    const message = error instanceof Error
      ? error.name === "AbortError"
        ? `request timed out after ${REQUEST_TIMEOUT_MS / 1_000}s`
        : error.message
      : String(error);
    return { ...base, ok: false, error: message };
  }
}

async function verifyAll(): Promise<VerificationResult[]> {
  const results = new Array<VerificationResult>(librarySeedItems.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < librarySeedItems.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await verifyOne(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, librarySeedItems.length) }, worker));
  return results;
}

const results = await verifyAll();
for (const result of results) {
  const number = String(result.index + 1).padStart(2, "0");
  if (result.ok) {
    console.log(`✓ ${number} ${result.itemTitle} — ${result.remoteCreator}: ${result.remoteTitle}`);
  } else {
    console.error(`✗ ${number} ${result.itemTitle} — ${result.error ?? "unknown failure"}`);
    console.error(`  ${result.url}`);
    if (result.remoteCreator || result.remoteTitle) {
      console.error(`  received: ${result.remoteCreator ?? "unknown creator"}: ${result.remoteTitle ?? "unknown title"}`);
    }
  }
}

const failures = results.filter((result) => !result.ok);
console.log(`\nVerified ${results.length - failures.length}/${results.length} tutorial links through YouTube oEmbed.`);
if (failures.length > 0) {
  console.error(`${failures.length} link${failures.length === 1 ? " needs" : "s need"} review.`);
  process.exitCode = 1;
}

import { mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { jam } from "../client/sdk";
import { previewPath } from "../shared/archive";
import { entrySchema } from "../shared/schemas";

/** Validate the public response and referenced previews; unrelated source files are never deployed. */
export async function validateArchive(directory: string) {
    const json = await readFile(join(directory, "api/brews.json"));
    const entries = z.array(entrySchema).parse(JSON.parse(json.toString()));

    if (new Set(entries.map((entry) => entry.repository)).size !== entries.length) {
        throw new Error("Duplicate archived repository");
    }

    const files = new Map<string, Uint8Array>([["api/brews.json", json]]);

    for (const entry of entries.filter((entry) => entry.hasScreenshot)) {
        const path = `api/${previewPath(entry)}`;
        const image = await readFile(join(directory, path));
        const decoder = sharp(image, { limitInputPixels: 640 * 480, failOn: "warning" });

        if ((await decoder.metadata()).format !== "webp") {
            throw new Error(`Expected an archived WebP: ${path}`);
        }

        await decoder.raw().toBuffer();
        files.set(path, image);
    }

    return { entries, files };
}

/** Read a consistent schema-v2 backup without creating policy files, inspecting Git or opening the API. */
export async function exportArchive(databasePath: string, destination = "archive", jamId = jam.id) {
    const output = resolve(destination);
    const source = resolve(databasePath);

    if (source === output || source.startsWith(`${output}${sep}`)) {
        throw new Error("The private database must be outside the archive destination");
    }

    const { Database } = await import("bun:sqlite");
    const { listPublicEntries } = await import("../server/storage");
    const db = new Database(source, { readonly: true, strict: true });
    let snapshot;

    try {
        if (db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version !== 2) {
            throw new Error("Archive export requires a schema-v2 database backup");
        }

        snapshot = db.transaction(() => {
            const entries = z.array(entrySchema).parse(listPublicEntries(db, jamId, -1));
            const image = db.query<{ image: Uint8Array }, [string, string, string]>(`
                SELECT image FROM submissions
                WHERE jam_id = ? AND repository = ? AND "commit" = ? AND status = 'approved'
            `);

            return {
                entries,
                images: entries.filter((entry) => entry.hasScreenshot).map((entry) => ({
                    path: `api/${previewPath(entry)}`,
                    bytes: image.get(jamId, entry.repository, entry.commit)!.image,
                })),
            };
        })();
    } finally {
        db.close();
    }

    await mkdir(dirname(output), { recursive: true });
    const staging = await mkdtemp(`${output}.tmp-`);

    try {
        await Bun.write(join(staging, "api/brews.json"), `${JSON.stringify(snapshot.entries, null, 4)}\n`);

        for (const image of snapshot.images) {
            await Bun.write(join(staging, image.path), image.bytes);
        }

        await validateArchive(staging);
        await rm(output, { recursive: true, force: true });
        await rename(staging, output);
    } finally {
        await rm(staging, { recursive: true, force: true });
    }

    return snapshot.entries;
}

if (import.meta.main) {
    const [databasePath, ...extra] = process.argv.slice(2);

    if (!databasePath || extra.length) {
        throw new Error("Usage: bun run archive:export /path/to/private/backup.sqlite");
    }

    const entries = await exportArchive(databasePath);
    console.log(`Exported ${entries.length} approved entries to archive/. Review before committing; archival is not enabled by export.`);
}

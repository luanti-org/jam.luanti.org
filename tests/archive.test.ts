import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { jam } from "../client/sdk";
import { exportArchive, validateArchive } from "../scripts/archive";
import { Store } from "../server/storage";
import { previewPath } from "../shared/archive";

test("export captures all current approvals and previews, leaves private data out, and replaces stale files", async () => {
    const directory = mkdtempSync(join(tmpdir(), "jam-export-"));
    const store = new Store(join(directory, "private"));

    try {
        const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).webp().toBuffer();
        const insert = store.db.query(`
            INSERT INTO submissions (jam_id, repository, commit_path, "commit", status,
                title, description, image, submitted_at, updated_at, revision)
            VALUES (?, ?, '/tree/{sha}', ?, ?, ?, ?, ?, ?, ?, 1)
        `);
        const repository = (index: number) => `https://github.com/test/game${index}`;
        const at = new Date(1000).toISOString();
        store.db.transaction(() => {
            for (let index = 0; index < 101; index++) {
                insert.run(jam.id, repository(index), "a".repeat(40), "approved", "Game", "Description",
                    index === 1 ? new Uint8Array() : image, at, at);
            }

            insert.run(jam.id, repository(0), "b".repeat(40), "pending", "PRIVATE", "Unreviewed", image, at, at);
            insert.run(jam.id, repository(200), "a".repeat(40), "pending", "PRIVATE", "Unreviewed", image, at, at);
            insert.run("another-jam", repository(201), "a".repeat(40), "approved", "PRIVATE", "Other jam", image, at, at);
        })();
        const database = join(store.dataDir, "jam.sqlite");
        const before = readFileSync(database);
        const output = join(directory, "archive");
        const entries = await exportArchive(database, output);
        expect(entries).toHaveLength(101);
        expect(entries.slice(0, 100)).toEqual(store.listEntries(jam.id));
        expect(readFileSync(database)).toEqual(before);
        expect(entries.find((entry) => entry.repository === repository(0))?.commit).toBe("a".repeat(40));
        expect(entries.find((entry) => entry.repository === repository(1))?.hasScreenshot).toBe(false);
        expect(JSON.stringify(entries)).not.toMatch(/PRIVATE|moderator|reason|revision/);
        const snapshot = await validateArchive(output);
        const original = entries.find((entry) => entry.repository === repository(0))!;
        expect(snapshot.files.get(`api/${previewPath(original)}`)).toEqual(image);

        store.moderate({ repository: original.repository, commit: "b".repeat(40), revision: 1, operation: "approve" },
            "private moderator", 2000, jam.id);
        const updated = await exportArchive(database, output);
        expect(updated.find((entry) => entry.repository === original.repository)?.commit).toBe("b".repeat(40));
        expect(await Bun.file(join(output, "api", previewPath(original))).exists()).toBe(false);
        const previous = await validateArchive(output);
        store.db.query("UPDATE submissions SET image = ? WHERE jam_id = ? AND repository = ? AND status = 'approved'")
            .run(Buffer.from("broken preview"), jam.id, original.repository);
        await expect(exportArchive(database, output)).rejects.toThrow();
        expect((await validateArchive(output)).files).toEqual(previous.files);
        const preview = join(output, "api", previewPath(updated[0]));
        rmSync(preview);
        await expect(validateArchive(output)).rejects.toThrow();
    } finally {
        store.close();
        rmSync(directory, { recursive: true, force: true });
    }
});

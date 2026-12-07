import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Entry } from "./schemas";

/** Include repository identity: forks may share a commit. Hex paths avoid URL and filesystem aliases. */
export function previewPath(entry: Pick<Entry, "repository" | "commit">) {
    const repository = bytesToHex(sha256(new TextEncoder().encode(entry.repository)));

    return `previews/${repository}/${entry.commit}.webp`;
}

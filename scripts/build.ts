import { cp, rm } from "node:fs/promises";
import { renderPage } from "../client/markdown";
import { jam } from "../client/sdk";
import { validateArchive } from "./archive";

/** Bun emits one literal head tag. Refuse unexpected output rather than publishing without the policy. */
export function insertCsp(html: string, policy: string) {
    if (html.split("<head>").length !== 2 || /http-equiv=["']Content-Security-Policy["']/i.test(html)) {
        throw new Error("Expected exactly one <head> and no existing Content-Security-Policy");
    }

    return html.replace("<head>", () => `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`);
}

if (import.meta.main) {
    const audience = jam.archived ? "" : (await import("../server/config")).loadPublicApiUrl();
    const archive = jam.archived ? await validateArchive("archive") : undefined;
    const outdir = "dist";

    await rm(outdir, {
        recursive: true,
        force: true,
    });

    const pages = jam.archived ? ["index", "guide"] as const : ["index", "guide", "admin"] as const;
    const result = await Bun.build({
        entrypoints: pages.map((page) => `client/${page}.html`),
        outdir,
        target: "browser",
        conditions: ["browser", "production"],
        define: { "process.env.PUBLIC_API_URL": JSON.stringify(audience) },
        minify: true,
        splitting: true,
    });

    if (!result.success) {
        throw new AggregateError(result.logs, "Client build failed");
    }

    const connections = jam.archived ? "'self'" : `'self' ${audience}`;
    const images = jam.archived ? "'self'" : `'self' blob: ${audience}`;
    const policy = `default-src 'none'; script-src 'self'; style-src 'self'; connect-src ${connections}; img-src ${images}; base-uri 'none'; form-action 'none'; object-src 'none'`;

    for (const page of pages) {
        const path = `${outdir}/${page}.html`;
        const template = await Bun.file(path).text();
        const html = await renderPage(template, page);
        await Bun.write(
            path,
            insertCsp(html, policy),
        );
    }

    for (const [path, bytes] of archive?.files ?? []) {
        await Bun.write(`${outdir}/${path}`, bytes);
    }

    await cp("historical/public", outdir, { recursive: true });
    await cp("LICENSE.txt", `${outdir}/LICENSE.txt`);

    console.log(`Built ${pages.join(", ")} pages in dist/`);
}

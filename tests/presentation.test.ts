import { afterEach, beforeEach, expect, test } from "bun:test";
import hosts from "../content/hosts.json";
import { getRepositoryStatus, ingredientCatalog, jam, submitBrew } from "../client/sdk";
import wizard from "../content/wizard.json";
import workshop from "../content/workshop.json";
import { renderMarkdown, renderPage, renderWizard, renderWorkshop } from "../client/markdown";
import { eventDates, recentlyPublished } from "../client/presentation";
import { archiveUrl } from "../client/download";
import { hosts as testHosts, jam as testJam } from "./fixtures/config";

const originalArchived = jam.archived;

beforeEach(() => {
    jam.archived = false;
});
afterEach(() => {
    jam.archived = originalArchived;
});

test("downloads pin commits for each archive format, preserving nested namespaces", () => {
    const commit = "a1b2c3d4".repeat(5);
    const cases = [
        ["github.com", "owner/game", `/archive/${commit}.zip`],
        ["gitlab.com", "group/subgroup/game", `/-/archive/${commit}/game-${commit}.zip`],
        ["bitbucket.org", "owner/game", `/get/${commit}.zip`],
    ];
    const original = hosts.slice();

    try {
        hosts.splice(0, hosts.length, ...testHosts);

        for (const [host, path, archive] of cases) {
            const repository = `https://${host}/${path}`;
            expect(archiveUrl(repository, commit)).toBe(`${repository}${archive}`);
        }

        expect(archiveUrl("https://new-host.example/owner/game", commit)).toBeNull();
    } finally {
        hosts.splice(0, hosts.length, ...original);
    }
});

test("recent publication includes this instant and expires at 24 hours, excluding future dates", () => {
    const now = Date.parse("2026-11-10T12:00:00Z");
    const at = (offset: number) => new Date(now + offset).toISOString();
    expect(recentlyPublished(at(0), now)).toBe(true);
    expect(recentlyPublished(at(-86400000 + 1), now)).toBe(true);
    expect(recentlyPublished(at(-86400000), now)).toBe(false);
    expect(recentlyPublished(at(-86400001), now)).toBe(false);
    expect(recentlyPublished(at(1), now)).toBe(false);
    expect(recentlyPublished("invalid", now)).toBe(false);
});

test("authored headings and document titles can position or omit the year without markup changes", async () => {
    const templates = await Promise.all(["index", "guide"].map((page) =>
        Bun.file(new URL(`../client/${page}.html`, import.meta.url)).text()));
    const originalHeading = workshop.heading;
    const originalPageTitle = workshop.pageTitle;

    try {
        for (const [authored, expected] of [
            ["{{year}}: {{title}}", `${jam.id}: ${workshop.title}`],
            ["{{title}} ({{year}} edition)", `${workshop.title} (${jam.id} edition)`],
            ["A workshop for small games", "A workshop for small games"],
        ]) {
            workshop.heading = authored;
            workshop.pageTitle = "{{title}}: the workshop";
            const copy = renderWorkshop();
            expect(copy.heading).toBe(expected);
            expect(copy.pageTitle).toBe(`${workshop.title}: the workshop`);

            for (const [i, page] of (["index", "guide"] as const).entries()) {
                const html = await renderPage(templates[i], page);
                let heading = "";
                let title = "";

                await new HTMLRewriter()
                    .on("h1", {
                        text(chunk) {
                            heading += chunk.text;
                        },
                    })
                    .on("title", {
                        text(chunk) {
                            title += chunk.text;
                        },
                    })
                    .transform(new Response(html))
                    .text();

                // Read the static output directly: scripts must not be needed to fix either string.
                expect(heading).toBe(expected);
                expect(title).toBe(page === "index" ? copy.pageTitle : copy.guide.title);
                expect(html).not.toContain('id="jam-year"');
                expect(html).not.toContain("{{year}}");
            }
        }
    } finally {
        workshop.heading = originalHeading;
        workshop.pageTitle = originalPageTitle;
    }
});

test("event dates follow the requested time zone across daylight saving changes", () => {
    const local = eventDates(testJam, "America/Los_Angeles");
    expect(local.startsAt).toContain("Oct 31, 2026");
    expect(local.startsAt).toContain("PDT");
    expect(local.endsAt).toContain("Nov 21, 2026");
    expect(local.endsAt).toContain("PST");
    expect(local.timeZone).toBe("America/Los_Angeles");
    const utc = eventDates(testJam, "UTC");
    expect(utc.startsAt).toContain("Nov 1, 2026");
    expect(utc.endsAt).toContain("Nov 22, 2026");
    expect(utc.timeZone).toBe("UTC");
});

test("Markdown resolves event values and optionally marks dates for localization", () => {
    const source = "{{startsAt}} to {{endsAt}} ({{timeZone}}). {{participationFile}} on {{supportedHosts}}.";
    const local = renderMarkdown(source, true);
    const guide = renderMarkdown(source);

    for (const name of ["startsAt", "endsAt", "timeZone"]) {
        expect(local).toContain(`data-event-value="${name}"`);
        expect(guide).not.toContain(`data-event-value="${name}"`);
    }

    expect(local).toContain(`datetime="${jam.startsAt}"`);
    expect(local).toContain(`datetime="${jam.endsAt}"`);
    expect(guide).toContain(Bun.escapeHTML(eventDates(jam, "UTC").startsAt));
    expect(guide).toContain(Bun.escapeHTML(eventDates(jam, "UTC").endsAt));
    expect(guide).toContain(jam.participationFile);
    expect(guide).toContain(hosts.map(({ host }) => host).join(", "));
    expect(local).not.toContain("{{");
    expect(guide).not.toContain("{{");
    expect(() => renderMarkdown("{{unknownValue}}")).toThrow("Unknown event value");
    const original = workshop.title;

    try {
        workshop.title = '<img src=x onerror="alert(1)">';
        const escaped = renderMarkdown("# {{title}}");
        expect(escaped).toContain("&lt;img");
        expect(escaped).not.toContain("<img");
    } finally {
        workshop.title = original;
    }
});

test("wizard configuration is separate and validates timer durations", () => {
    expect(renderWizard()).toEqual({ ...wizard, quips: [...wizard.quips, ...wizard.submissionQuips] });
    const original = wizard.speechDurationMs;

    try {
        wizard.speechDurationMs = 0;
        expect(() => renderWizard()).toThrow("Wizard timings");
        wizard.speechDurationMs = 2147483648;
        expect(() => renderWizard()).toThrow("Wizard timings");
    } finally {
        wizard.speechDurationMs = original;
    }
});

test("Markdown widgets occupy whole paragraphs, preserve order and reject duplicate or inline controls", () => {
    const widgets = { submission: '<form id="example-form"></form>' };
    const html = renderMarkdown("Before.\n\n{{!submission}}\n\nAfter {{engine}}.", true, widgets);
    expect(html).toContain('<p>Before.</p>\n<form id="example-form"></form>\n<p>After');
    expect(html).not.toContain("<p><form");
    expect(html).toContain(jam.engine);
    expect(() => renderMarkdown("Text {{!submission}}.", true, widgets)).toThrow("own paragraph");
    expect(() => renderMarkdown("{{!submission}}\n\n{{!submission}}", true, widgets)).toThrow("Duplicate widget");
    expect(() => renderMarkdown("{{!unknownWidget}}", true, widgets)).toThrow("Unknown widget");
    expect(() => renderMarkdown("{{submission}}", true, widgets)).toThrow("Unknown event value");
    expect(() => renderMarkdown("{{!engine}}", true, widgets)).toThrow("Unknown widget");
    expect(renderMarkdown("{{engine}}\n\n{{!engine}}", true, { engine: "<aside>Widget</aside>" }))
        .toContain(`<p>${jam.engine}</p>\n<aside>Widget</aside>`);
});

test("widget examples stay literal in code while event values in code remain escaped", () => {
    const source = "`{{!submission}}` and `{{engine}}`.\n\n```md\n{{!submission}}\n{{!unknownWidget}}\n```";
    const html = renderMarkdown(source, true, { submission: "<form></form>" });
    expect(html).toContain("<code>{{!submission}}</code>");
    expect(html).toContain(`<code>${jam.engine}</code>`);
    expect(html).toContain("{{!unknownWidget}}");
    expect(html).not.toContain("<form");
});

test("composed widgets have resolved labels in static HTML and pantry widgets supply the script-free guide", async () => {
    const copy = renderWorkshop();
    const index = await renderPage(await Bun.file(new URL("../client/index.html", import.meta.url)).text(), "index");
    let forms = 0;
    let label = "";
    let placeholder = "";

    await new HTMLRewriter()
        .on("#cauldron-content #submit-form", { element() { forms++; } })
        .on("#submit-label", { text(chunk) { label += chunk.text; } })
        .on("#repository", { element(element) { placeholder = element.getAttribute("placeholder")!; } })
        .transform(new Response(index)).text();
    expect(forms).toBe(1);
    expect(label).toBe(copy.submission.submit);
    expect(placeholder).toBe(copy.submission.repositoryPlaceholder);
    expect(index).toContain(`aria-label="${copy.submission.repositoryLabel}"`);
    expect(index).toContain('data-prose="cauldron" data-rendered');
    expect(index).not.toContain('aria-describedby="cauldron-content"');
    expect(index).not.toContain("{{");

    const guide = await renderPage(await Bun.file(new URL("../client/guide.html", import.meta.url)).text(), "guide");
    let entries = 0;
    await new HTMLRewriter().on('[data-prose="pantry"] article h4', {
        element() {
            entries++;
        },
    })
        .transform(new Response(guide)).text();
    expect(entries).toBe(ingredientCatalog.length);
    expect(guide).not.toMatch(/<script\b|<form\b|\{\{/);
});

test("the SDK normalizes HTTP repository inputs and rejects unsupported schemes before transport", async () => {
    const repository = "https://github.com/o/g";
    let calls = 0;
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls++;
        const url = new URL(String(input));
        expect(url.origin).toBe("https://api.example.org");

        if (url.pathname === "/api/brews/submit") {
            expect(JSON.parse(String(init?.body))).toEqual({ repository: "https://www.github.com/O/G.git" });
        } else {
            expect(url.pathname).toBe("/api/submissions");
            expect(url.searchParams.get("repository")).toBe("https://www.github.com/O/G.git");
        }

        return Response.json({ repository, commit: "a".repeat(40), commitUrl: "https://github.com/o/g/tree/" + "a".repeat(40),
            submittedAt: new Date().toISOString(), status: "pending", reason: null });
    }) as typeof fetch;

    for (const url of [
        "ftp://github.com/o/g", "ssh://github.com/o/g", "git://github.com/o/g", "git@github.com:o/g",
        "mailto:github.com/o/g", "javascript:alert(1)", "data:text/plain,github.com/o/g", "custom:443/o/g", "ftp://",
    ]) {
        for (const operation of [submitBrew, getRepositoryStatus]) {
            expect(() => operation("https://api.example.org", url, { fetch: fetcher })).toThrow();
        }
    }

    expect(calls).toBe(0);

    for (const prefix of ["", "http://", "https://", "HTTP://", "HTTPS://"]) {
        for (const operation of [submitBrew, getRepositoryStatus]) {
            expect((await operation("https://api.example.org", `${prefix}www.github.com/O/G.git`, { fetch: fetcher })).repository)
                .toBe(repository);
        }
    }

    expect(calls).toBe(10);
});

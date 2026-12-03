// Behavioral tests own their inputs; operator edits must not change their boundaries.
export const jam = {
    id: "test-jam",
    engine: "Luanti test version",
    participationFile: "TEST-JAM.md",
    startsAt: "2026-11-01T00:00:00Z",
    endsAt: "2026-11-22T00:00:00Z",
    gracePeriodDays: 7,
};

export const limits = {
    apiPerMinute: 300,
    apiPerHour: 5000,
    apiTrackedIps: 10000,
    inspectionPerIpPerHour: 20,
    inspectionPerRepositoryPerHour: 60,
    inspectionGlobalPerHour: 100,
    inspectionTimeoutsPerHour: 2,
};

export const smallInspectionLimits = {
    inspectionPerIpPerHour: 3,
    inspectionPerRepositoryPerHour: 5,
    inspectionGlobalPerHour: 10,
};

export const hosts = [
    { host: "github.com", nested: false, lowercase: true, commit: "/tree/{sha}", archive: "/archive/{sha}.zip" },
    { host: "gitlab.com", nested: true, lowercase: true, commit: "/-/tree/{sha}", archive: "/-/archive/{sha}/{repo}-{sha}.zip" },
    { host: "bitbucket.org", nested: false, lowercase: false, commit: "/src/{sha}", archive: "/get/{sha}.zip" },
] as const;

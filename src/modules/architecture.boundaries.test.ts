import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(process.cwd(), "src/modules");
const SRC_ROOT = path.resolve(process.cwd(), "src");
const SUPABASE_FUNCTIONS_ROOT = path.resolve(process.cwd(), "supabase/functions");

type Layer = "domain" | "application" | "infrastructure" | "presentation";

async function listTsFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) return listTsFiles(fullPath);
      if (!entry.isFile()) return [];
      if (!entry.name.endsWith(".ts")) return [];
      return [fullPath];
    }),
  );

  return files.flat();
}

async function listSourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) return listSourceFiles(fullPath);
      if (!entry.isFile()) return [];
      if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".vue")) return [];
      return [fullPath];
    }),
  );

  return files.flat();
}

function toModuleRelative(filePath: string): string {
  return path.relative(ROOT, filePath).split(path.sep).join("/");
}

function extractImports(source: string): string[] {
  return Array.from(source.matchAll(/from\s+["']([^"']+)["']/g))
    .map((match) => match[1])
    .filter((importPath): importPath is string => typeof importPath === "string");
}

function isLayerFile(filePath: string, layer: Layer): boolean {
  return new RegExp(`/${layer}/.+\\.ts$`).test(filePath);
}

function isProductionTsFile(filePath: string): boolean {
  return filePath.endsWith(".ts") && !filePath.endsWith(".test.ts");
}

function isPresentationStoreWrapper(filePath: string): boolean {
  return filePath.includes("/presentation/stores/");
}

function moduleName(filePath: string): string {
  return toModuleRelative(filePath).split("/")[0] ?? "";
}

function resolvedModuleNameFromImport(filePath: string, importPath: string): string | null {
  if (importPath.startsWith("@/modules/")) {
    const parts = importPath.split("/");
    return parts[2] ?? null;
  }

  if (importPath.startsWith("./") || importPath.startsWith("../")) {
    const resolvedPath = path.resolve(path.dirname(filePath), importPath);
    return moduleName(resolvedPath);
  }

  return null;
}

function importTargetsLayer(filePath: string, importPath: string, layer: Layer): boolean {
  const aliasLayerImport = new RegExp(`^@/modules/[^/]+/${layer}(?:$|/)`).test(importPath);
  if (aliasLayerImport) return true;

  if (importPath.startsWith("./") || importPath.startsWith("../")) {
    const resolvedPath = path.resolve(path.dirname(filePath), importPath);
    const resolvedRelative = toModuleRelative(resolvedPath);
    return new RegExp(`/${layer}(?:/|$)`).test(`/${resolvedRelative}`);
  }

  return false;
}

describe("module architecture boundaries", () => {
  it("domain layer does not import services/stores/presentation/infrastructure", async () => {
    const allFiles = await listTsFiles(ROOT);
    const domainFiles = allFiles.filter((filePath) => isLayerFile(filePath, "domain"));

    const violations: string[] = [];

    for (const filePath of domainFiles) {
      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);

      for (const importPath of importPaths) {
        const isViolation =
          importPath.startsWith("@/services/") ||
          importPath.startsWith("@/stores/") ||
          importTargetsLayer(filePath, importPath, "infrastructure") ||
          importTargetsLayer(filePath, importPath, "presentation");

        if (isViolation) {
          violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("domain production files only use allowed domain imports", async () => {
    const allFiles = await listTsFiles(ROOT);
    const domainProductionFiles = allFiles.filter(
      (filePath) => isLayerFile(filePath, "domain") && isProductionTsFile(filePath),
    );

    const violations: string[] = [];

    for (const filePath of domainProductionFiles) {
      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);
      const currentModule = moduleName(filePath);

      for (const importPath of importPaths) {
        if (importPath.startsWith("@/")) {
          const allowedAlias = /^@\/modules\/[^/]+\/domain(\/|$)/.test(importPath);
          if (!allowedAlias) {
            violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
          }
          continue;
        }

        if (importPath.startsWith("./")) {
          continue;
        }

        if (importPath.startsWith("../")) {
          const resolvedPath = path.resolve(path.dirname(filePath), importPath);
          const resolvedRelative = toModuleRelative(resolvedPath);
          const sameModule = moduleName(resolvedPath) === currentModule;
          const inDomain = /\/domain\//.test(`/${resolvedRelative}`);
          if (!sameModule || !inDomain) {
            violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("application production files stay isolated from UI and storage tech", async () => {
    const allFiles = await listTsFiles(ROOT);
    const applicationProductionFiles = allFiles.filter(
      (filePath) => isLayerFile(filePath, "application") && isProductionTsFile(filePath),
    );

    const violations: string[] = [];

    for (const filePath of applicationProductionFiles) {
      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);
      const currentModule = moduleName(filePath);

      for (const importPath of importPaths) {
        if (importTargetsLayer(filePath, importPath, "presentation")) {
          violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
          continue;
        }

        if (importTargetsLayer(filePath, importPath, "infrastructure")) {
          const importedModule = resolvedModuleNameFromImport(filePath, importPath);
          if (importedModule && importedModule !== currentModule) {
            violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
          }
        }

        if (importPath === "google-spreadsheet") {
          violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
        }
      }

      const hasRuntimeLocalStorageUsage = source
        .split("\n")
        .some((line) => /\blocalStorage\./.test(line) && !/^\s*(?:\/\/|\*|\/\*)/.test(line));
      if (hasRuntimeLocalStorageUsage) {
        violations.push(toModuleRelative(filePath));
      }

      if (/\bGoogleSpreadsheet\b/.test(source)) {
        violations.push(toModuleRelative(filePath));
      }
    }

    expect(violations).toEqual([]);
  });

  it("infrastructure production files do not import presentation", async () => {
    const allFiles = await listTsFiles(ROOT);
    const infrastructureProductionFiles = allFiles.filter(
      (filePath) => isLayerFile(filePath, "infrastructure") && isProductionTsFile(filePath),
    );

    const violations: string[] = [];

    for (const filePath of infrastructureProductionFiles) {
      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);

      for (const importPath of importPaths) {
        if (importTargetsLayer(filePath, importPath, "presentation")) {
          violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("source files use module facades instead of deep alias imports", async () => {
    const allFiles = await listSourceFiles(SRC_ROOT);
    const sourceFiles = allFiles.filter((filePath) => {
      if (filePath.includes("/node_modules/")) return false;
      if (filePath.includes("/docs/")) return false;
      if (filePath.endsWith(".test.ts")) return false;
      return true;
    });

    const violations: string[] = [];

    for (const filePath of sourceFiles) {
      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);

      for (const importPath of importPaths) {
        let isDeepImport = false;

        if (importPath.startsWith("@/modules/")) {
          isDeepImport = /^@\/modules\/[^/]+\/(domain|application|presentation)\/.+/.test(
            importPath,
          );
        } else if (importPath.startsWith("./") || importPath.startsWith("../")) {
          const resolvedPath = path.resolve(path.dirname(filePath), importPath);
          const resolvedRelative = toModuleRelative(resolvedPath);
          const match = /^\/?([^/]+)\/(domain|application|presentation)\/(.+)$/.exec(
            resolvedRelative,
          );
          if (match?.[3] && match[3] !== "index.ts" && match[3] !== "index.vue") {
            const importedLayer = match[2];

            // What is the current layer?
            const currentRelative = toModuleRelative(filePath);
            const currentMatch =
              /^\/?([^/]+)\/(domain|application|presentation|infrastructure)\//.exec(
                currentRelative,
              );
            const currentLayer = currentMatch ? currentMatch[2] : null;
            const currentModule = currentMatch ? currentMatch[1] : null;

            const importedModule = match[1];

            if (importedLayer === "domain" || importedLayer === "application") {
              // Deep import to domain/application is only bad if it's from a different module,
              // or if it's from the presentation layer bypassing the facade.
              if (currentModule !== importedModule) {
                isDeepImport = true;
              } else if (currentLayer === "presentation") {
                isDeepImport = true;
              }
            }
          }
        }

        if (isDeepImport) {
          const relativePath = path.relative(SRC_ROOT, filePath).split(path.sep).join("/");
          violations.push(`${relativePath} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("source files do not import legacy shared module aliases", async () => {
    const allFiles = await listSourceFiles(SRC_ROOT);
    const sourceFiles = allFiles.filter((filePath) => {
      if (filePath.includes("/node_modules/")) return false;
      if (filePath.includes("/docs/")) return false;
      if (filePath.endsWith(".test.ts")) return false;
      return true;
    });

    const violations: string[] = [];

    for (const filePath of sourceFiles) {
      const relativePath = path.relative(SRC_ROOT, filePath).split(path.sep).join("/");

      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);

      for (const importPath of importPaths) {
        const isLegacySharedAlias =
          /^@\/modules\/shared\/(domain|application|presentation|infrastructure)\b/.test(
            importPath,
          );
        if (isLegacySharedAlias) {
          violations.push(`${relativePath} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
  it("presentation production files only use allowlisted store imports", async () => {
    const allFiles = await listTsFiles(ROOT);
    const presentationProductionFiles = allFiles.filter(
      (filePath) => isLayerFile(filePath, "presentation") && isProductionTsFile(filePath),
    );

    const violations: string[] = [];

    for (const filePath of presentationProductionFiles) {
      if (isPresentationStoreWrapper(filePath)) continue;

      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);

      for (const importPath of importPaths) {
        if (!importPath.startsWith("@/stores/")) continue;
        violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
      }
    }

    expect(violations).toEqual([]);
  });
  it("views and shared presentation files do not import module domain/application/infrastructure layers directly", async () => {
    const viewFiles = await listSourceFiles(path.resolve(SRC_ROOT, "views"));
    const sharedPresentationFiles = await listSourceFiles(
      path.resolve(SRC_ROOT, "shared/presentation"),
    );
    const sourceFiles = [...viewFiles, ...sharedPresentationFiles].filter((filePath) => {
      if (filePath.endsWith(".test.ts")) return false;
      return true;
    });

    const violations: string[] = [];

    for (const filePath of sourceFiles) {
      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);

      for (const importPath of importPaths) {
        if (!importPath.startsWith("@/modules/")) continue;

        const importsRestrictedLayer =
          /^@\/modules\/[^/]+\/(domain|application|infrastructure)(\/|$)/.test(importPath);

        if (importsRestrictedLayer) {
          const relativePath = path.relative(SRC_ROOT, filePath).split(path.sep).join("/");
          violations.push(`${relativePath} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("module page components keep orchestration in composables/stores", async () => {
    const pageComponents: string[] = [
      path.resolve(ROOT, "../views/HomeTab.vue"),
      path.resolve(ROOT, "../views/InsightsTab.vue"),
      path.resolve(ROOT, "../views/PlanTab.vue"),
      path.resolve(ROOT, "../views/CoachTab.vue"),
    ];

    const violations: string[] = [];

    for (const filePath of pageComponents) {
      const source = await readFile(filePath, "utf-8");
      const hasDirectStoreUsage = /\buse[A-Za-z0-9]+Store\(/.test(source);
      if (hasDirectStoreUsage) {
        violations.push(toModuleRelative(filePath));
      }
    }

    expect(violations).toEqual([]);
  });

  it("presentation store files use facades for cross-module domain/application/infrastructure imports", async () => {
    const allFiles = await listTsFiles(ROOT);
    const presentationStoreFiles = allFiles.filter(
      (filePath) =>
        isLayerFile(filePath, "presentation") &&
        isProductionTsFile(filePath) &&
        isPresentationStoreWrapper(filePath),
    );

    const violations: string[] = [];

    for (const filePath of presentationStoreFiles) {
      const source = await readFile(filePath, "utf-8");
      const importPaths = extractImports(source);
      const currentModule = moduleName(filePath);

      for (const importPath of importPaths) {
        const targetsRestrictedLayer =
          importTargetsLayer(filePath, importPath, "domain") ||
          importTargetsLayer(filePath, importPath, "application") ||
          importTargetsLayer(filePath, importPath, "infrastructure");

        if (!targetsRestrictedLayer) continue;

        const importedModule = resolvedModuleNameFromImport(filePath, importPath);
        if (
          importedModule &&
          importedModule !== currentModule &&
          importedModule !== "sharedKernel"
        ) {
          violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("presentation facades do not re-export infrastructure or create cycles with shared presentation", async () => {
    const allFiles = await listTsFiles(ROOT);
    const violations = [
      ...(await findFacadeInfraViolations(allFiles)),
      ...(await findSharedPresentationCycleViolations(allFiles)),
    ];
    expect(violations).toEqual([]);
  });
});

async function findFacadeInfraViolations(allFiles: string[]): Promise<string[]> {
  const facadeFiles = allFiles.filter(
    (filePath) =>
      isLayerFile(filePath, "presentation") &&
      isProductionTsFile(filePath) &&
      (path.basename(filePath) === "index.ts" || path.basename(filePath) === "contracts.ts"),
  );

  const violations: string[] = [];
  for (const filePath of facadeFiles) {
    const source = await readFile(filePath, "utf-8");
    for (const importPath of extractImports(source)) {
      if (importTargetsLayer(filePath, importPath, "infrastructure")) {
        violations.push(`${toModuleRelative(filePath)} -> ${importPath}`);
      }
    }
  }
  return violations;
}

async function listSharedImportedModules(): Promise<Map<string, Set<string>>> {
  const sharedPresentationFiles = (
    await listSourceFiles(path.resolve(SRC_ROOT, "shared/presentation"))
  ).filter((filePath) => !filePath.endsWith(".test.ts"));

  const sharedImportedModules = new Map<string, Set<string>>();
  for (const filePath of sharedPresentationFiles) {
    const source = await readFile(filePath, "utf-8");
    const importedModules = new Set(
      extractImports(source)
        .filter((importPath) => importPath.startsWith("@/modules/"))
        .map((importPath) => importPath.split("/")[2])
        .filter((mod): mod is string => Boolean(mod)),
    );
    if (importedModules.size > 0) {
      const aliasPath = `@/${path.relative(SRC_ROOT, filePath).split(path.sep).join("/")}`;
      sharedImportedModules.set(aliasPath.replace(/\.(ts|vue)$/, ""), importedModules);
    }
  }
  return sharedImportedModules;
}

async function findSharedPresentationCycleViolations(allFiles: string[]): Promise<string[]> {
  const sharedImportedModules = await listSharedImportedModules();
  const modulePresentationFiles = allFiles.filter(
    (filePath) => isLayerFile(filePath, "presentation") && isProductionTsFile(filePath),
  );

  const violations: string[] = [];
  for (const filePath of modulePresentationFiles) {
    const currentModule = moduleName(filePath);
    const source = await readFile(filePath, "utf-8");
    for (const importPath of extractImports(source)) {
      const normalizedImport = importPath.replace(/\.(ts|vue)$/, "");
      if (sharedImportedModules.get(normalizedImport)?.has(currentModule)) {
        violations.push(`${toModuleRelative(filePath)} <-> ${importPath}`);
      }
    }
  }
  return violations;
}

describe("Deload Read-Model Boundaries", () => {
  it("forces presentation views, composables, and components to consume DeloadPhaseContext / TrainingPhaseSnapshot instead of low-level deload helpers", async () => {
    const forbiddenIdentifiers = [
      "getDeloadExcludeRanges",
      "filterLogsForDeloadPhase",
      "resolveDeloadTimestampStaleReason",
      "getActiveDeloadRange",
      "clampSessionBoundaryToDeloadPhase",
      "projectDeloadWorkout",
      "isInExcludeRanges",
      "resolveActiveDeloadSessionState",
      "resolveActiveDeloadTodaySession",
    ];
    const allSrcFiles = (await listSourceFiles(SRC_ROOT)).filter(
      (filePath) => !filePath.endsWith(".test.ts"),
    );
    const presentationUiFiles = allSrcFiles.filter((filePath) => {
      const rel = path.relative(SRC_ROOT, filePath).split(path.sep).join("/");
      return (
        rel.startsWith("views/") ||
        rel.includes("/presentation/composables/") ||
        rel.includes("/presentation/components/") ||
        rel.includes("/presentation/helpers/")
      );
    });
    const violations: string[] = [];

    for (const filePath of presentationUiFiles) {
      const source = await readFile(filePath, "utf-8");
      const rel = path.relative(SRC_ROOT, filePath).split(path.sep).join("/");
      for (const token of forbiddenIdentifiers) {
        if (new RegExp(`\\b${token}\\b`).test(source)) {
          violations.push(`${rel} bypasses phase read-model via ${token}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe("Supabase Edge Function Boundaries", () => {
  it("keeps Supabase Edge Functions completely isolated from frontend src/ and @/modules/", async () => {
    const fnFiles = (await listTsFiles(SUPABASE_FUNCTIONS_ROOT)).filter(
      (f) => !f.endsWith(".test.ts") && !f.endsWith(".d.ts"),
    );
    const violations: string[] = [];

    for (const filePath of fnFiles) {
      const source = await readFile(filePath, "utf-8");
      for (const importPath of extractImports(source)) {
        if (importPath.startsWith("@/") || importPath.includes("/src/")) {
          violations.push(`${path.relative(SUPABASE_FUNCTIONS_ROOT, filePath)} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("forbids _shared modules from importing function-specific directories", async () => {
    const sharedDir = path.resolve(SUPABASE_FUNCTIONS_ROOT, "_shared");
    const sharedFiles = (await listTsFiles(sharedDir)).filter((f) => !f.endsWith(".test.ts"));
    const violations: string[] = [];

    for (const filePath of sharedFiles) {
      const source = await readFile(filePath, "utf-8");
      for (const importPath of extractImports(source)) {
        if (
          importPath.includes("../ai-coach/") ||
          importPath.includes("../auth-token/") ||
          importPath.includes("../billing/") ||
          importPath.includes("../billing-webhook/") ||
          importPath.includes("../delete-account/")
        ) {
          violations.push(`${path.relative(SUPABASE_FUNCTIONS_ROOT, filePath)} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps pure ai-coach backend modules (prompt, schemas, postProcess, planAudit) and shared deloadMath/planMath free of HTTP/network side effects", async () => {
    const pureFiles = [
      "_shared/deloadMath.ts",
      "_shared/planMath.ts",
      "ai-coach/prompt.ts",
      "ai-coach/schemas.ts",
      "ai-coach/postProcess.ts",
      "ai-coach/planAudit.ts",
    ];
    const forbiddenTokens = ["Deno.serve", "getDenoRuntime", "fetch(", "npm:jose"];
    const violations: string[] = [];

    for (const relPath of pureFiles) {
      const source = await readFile(path.resolve(SUPABASE_FUNCTIONS_ROOT, relPath), "utf-8");
      for (const token of forbiddenTokens) {
        if (source.includes(token)) {
          violations.push(`${relPath} contains forbidden token "${token}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps shared _shared/deloadMath.ts and _shared/planMath.ts strictly zero-import and restricts frontend imports to their owning domain layers", async () => {
    for (const sharedFile of ["_shared/deloadMath.ts", "_shared/planMath.ts"]) {
      const source = await readFile(path.resolve(SUPABASE_FUNCTIONS_ROOT, sharedFile), "utf-8");
      expect(extractImports(source)).toEqual([]);
      for (const token of ["Deno.", "getDenoRuntime", "fetch(", "npm:"]) {
        expect(source.includes(token)).toBe(false);
      }
    }

    const allSrcFiles = (await listSourceFiles(SRC_ROOT)).filter(
      (filePath) => !filePath.endsWith(".test.ts"),
    );
    const violations: string[] = [];

    for (const filePath of allSrcFiles) {
      const source = await readFile(filePath, "utf-8");
      const rel = path.relative(SRC_ROOT, filePath).split(path.sep).join("/");
      const isDeloadOwner = rel.startsWith("modules/trainingInsights/domain/");
      const isPlanMathOwner = rel.startsWith("modules/aiCoach/domain/");

      for (const importPath of extractImports(source)) {
        const targetsSharedEdge =
          importPath.startsWith("@shared-edge/") || importPath.includes("supabase/functions");
        const isAllowed =
          (isDeloadOwner && importPath === "@shared-edge/deloadMath") ||
          (isPlanMathOwner && importPath === "@shared-edge/planMath");
        if (targetsSharedEdge && !isAllowed) {
          violations.push(`${rel} -> ${importPath}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

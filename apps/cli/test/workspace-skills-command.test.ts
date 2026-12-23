import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Command, type OutputConfiguration } from "commander";
import { describe, expect, it } from "vitest";
import { createSkillsCommand } from "../src/features/skills/command.js";

const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../skill-data");
const expectedNames = [
  "base",
  "blob",
  "board",
  "core",
  "doc",
  "embed",
  "cross-unit-formula",
  "html-view",
  "sheet",
  "slide",
] as const;

describe("Workspace CLI skills command", () => {
  it("matches the production list, get, and path JSON contracts", async () => {
    await expect(runSkills(["skills", "list", "--json"])).resolves.toMatchObject({
      success: true,
      data: expectedNames.map((name) => ({ name })),
    });
    await expect(runSkills(["skills", "get", "core", "--json"])).resolves.toMatchObject({
      success: true,
      data: [{ name: "core", content: expect.any(String) }],
    });
    await expect(runSkills(["skills", "path", "core", "--json"])).resolves.toEqual({
      success: true,
      data: { name: "core", path: join(skillRoot, "core") },
    });
    await expect(runSkills(["skills", "path", "--json"])).resolves.toEqual({
      success: true,
      data: { paths: [skillRoot] },
    });
  });

  it("discovers and reads the CLI file binding from core", async () => {
    const path = "references/files-and-sources.md";
    const content = await readFile(join(skillRoot, "core", path), "utf8");
    const entry = await runSkills(["skills", "get", "core", "--json"]);
    expect(entry.data).toEqual([
      expect.objectContaining({
        resources: [{ path, readCommand: `officelab skills read core ${path}` }],
      }),
    ]);
    expect(await runSkills(["skills", "read", "core", path, "--json"])).toEqual({
      success: true,
      data: { name: "core", path, content },
    });
  });

  it("discovers Blob as a standalone Skill and resolves its installed path", async () => {
    const located = await runSkills(["skills", "path", "blob", "--json"]);
    const path = (located.data as { path: string }).path;
    const source = await readFile(join(path, "SKILL.md"), "utf8");
    const result = await runSkills(["skills", "get", "blob", "--json"]);
    expect(result.data).toEqual([{ name: "blob", content: source }]);
    const all = await runSkills(["skills", "get", "--all", "--json"]);
    expect(all.data).toContainEqual({ name: "blob", content: source });
  });

  it("loads HTML View authoring references on demand and resolves every local link", async () => {
    const entry = await runSkills(["skills", "get", "html-view", "--json"]);
    const data = (entry.data as Array<{ content: string; files?: unknown }>)[0]!;
    expect(data.files).toBeUndefined();
    const full = await runSkills(["skills", "get", "html-view", "--full", "--json"]);
    const files = (full.data as Array<{ files: Array<{ path: string; content: string }> }>)[0]!
      .files;
    expect(files.map((file) => file.path)).toEqual([
      "references/adding-records.md",
      "references/authoring.md",
      "references/charts.md",
      "references/design.md",
      "references/frontend-libraries.md",
      "references/local-preview.md",
      "templates/bauhaus-blocks.univer.html",
      "templates/blueprint-timeline.univer.html",
      "templates/broadsheet.univer.html",
      "templates/brutalist-board.univer.html",
      "templates/citron-poster.univer.html",
      "templates/meeting-slides.univer.html",
      "templates/night-gauge.univer.html",
      "templates/swiss-report.univer.html",
      "templates/trading-desk.univer.html",
      "templates/wenkai-notebook.univer.html",
    ]);
    const located = await runSkills(["skills", "path", "html-view", "--json"]);
    const root = (located.data as { path: string }).path;
    for (const file of [{ path: "SKILL.md", content: data.content }, ...files]) {
      expect(await readFile(join(root, file.path), "utf8")).toBe(file.content);
      for (const link of file.content.matchAll(/\]\(([^)]+\.(?:md|html))\)/g)) {
        if (/^[a-z]+:/i.test(link[1]!)) continue;
        expect(await readFile(resolve(root, dirname(file.path), link[1]!), "utf8")).not.toBe("");
      }
    }
  });

  it("discovers and reads each HTML reference entirely through CLI commands", async () => {
    const entry = await runSkills(["skills", "get", "html-view", "--json"]);
    const data = (
      entry.data as Array<{
        resources: Array<{ path: string; readCommand: string }>;
        files?: unknown;
      }>
    )[0]!;
    expect(data.files).toBeUndefined();
    expect(data.resources).toHaveLength(16);
    expect(data.resources).toContainEqual({
      path: "references/local-preview.md",
      readCommand: "officelab skills read html-view references/local-preview.md",
    });
    const text = await runSkillsText(["skills", "get", "html-view"]);
    expect(text).not.toContain(skillRoot);
    for (const resource of data.resources) {
      expect(text).toContain(resource.readCommand);
      const args = resource.readCommand.split(" ").slice(1);
      const content = await readFile(join(skillRoot, "html-view", resource.path), "utf8");
      expect(await runSkills([...args, "--json"])).toEqual({
        success: true,
        data: { name: "html-view", path: resource.path, content },
      });
      expect(await runSkillsText(args)).toBe(`${content.trimEnd()}\n`);
    }
  });

  it("rejects unlisted and traversal paths instead of reading arbitrary files", async () => {
    for (const path of [
      "../core/SKILL.md",
      "references/../../core/SKILL.md",
      "SKILL.md",
      join(skillRoot, "core/SKILL.md"),
      "references/missing.md",
    ]) {
      await expect(runSkillsText(["skills", "read", "html-view", path])).rejects.toMatchObject({
        code: "skill-resource-error",
      });
    }
    await expect(
      runSkillsText(["skills", "read", "unknown", "references/a.md"]),
    ).rejects.toMatchObject({ code: "skill-resource-error" });
  });

  it("loads Board references only on demand and resolves their installed paths", async () => {
    const entry = await runSkills(["skills", "get", "board", "--json"]);
    const data = entry.data as Array<{ content: string; files?: unknown }>;
    expect(data[0]?.files).toBeUndefined();
    const full = await runSkills(["skills", "get", "board", "--full", "--json"]);
    const files = (full.data as Array<{ files: Array<{ path: string; content: string }> }>)[0]!
      .files;
    expect(files).toHaveLength(10);
    const located = await runSkills(["skills", "path", "board", "--json"]);
    const root = (located.data as { path: string }).path;
    const documents = [{ path: "SKILL.md", content: data[0]!.content }, ...files];
    for (const document of documents) {
      for (const link of document.content.matchAll(/\]\(([^)]+\.md)\)/g)) {
        if (/^[a-z]+:/i.test(link[1]!)) continue;
        const target = resolve(root, dirname(document.path), link[1]!);
        expect(await readFile(target, "utf8")).not.toBe("");
      }
    }
    for (const file of files)
      expect(await readFile(join(root, file.path), "utf8")).toBe(file.content);
  });

  it("loads Sheet references only on demand and resolves their installed paths", async () => {
    const entry = await runSkills(["skills", "get", "sheet", "--json"]);
    const data = entry.data as Array<{ content: string; files?: unknown }>;
    expect(data[0]?.files).toBeUndefined();
    const full = await runSkills(["skills", "get", "sheet", "--full", "--json"]);
    const files = (full.data as Array<{ files: Array<{ path: string; content: string }> }>)[0]!
      .files;
    expect(files).toHaveLength(14);
    const located = await runSkills(["skills", "path", "sheet", "--json"]);
    const root = (located.data as { path: string }).path;
    const documents = [{ path: "SKILL.md", content: data[0]!.content }, ...files];
    for (const document of documents) {
      for (const link of document.content.matchAll(/\]\(([^)]+\.md)\)/g)) {
        if (/^[a-z]+:/i.test(link[1]!)) continue;
        const target = resolve(root, dirname(document.path), link[1]!);
        expect(await readFile(target, "utf8")).not.toBe("");
      }
    }
    for (const file of files)
      expect(await readFile(join(root, file.path), "utf8")).toBe(file.content);
    const chartRef = await runSkillsText(["skills", "read", "sheet", "references/charts.md"]);
    expect(chartRef).toContain("FWorksheet.newChart");
  });

  it("bundles the current direct-owner Chart Facade contract", async () => {
    const contracts = [
      {
        name: "board",
        owner: "FBoard.newChart",
        insert: "await board.insertChart(info)",
        read: "board.getCharts()",
        stale: ["board.charts", "FBoardCharts", "setData(values).commit()"],
      },
      {
        name: "doc",
        owner: "FDocument.newChart",
        insert: "await doc.insertChart(info)",
        read: "doc.getCharts()",
        stale: [
          "doc.charts",
          "FDocumentCharts",
          "univerAPI.Enum.DocChartInsertAnchorKind",
          "setData(values).commit()",
        ],
      },
      {
        name: "slide",
        owner: "FSlide.newChart",
        insert: "await slide.insertChart(info)",
        read: "slide.getCharts()",
        stale: ["slide.charts", "FSlideCharts", "setData(values).commit()"],
      },
    ] as const;

    for (const contract of contracts) {
      const result = await runSkills(["skills", "get", contract.name, "--full", "--json"]);
      const data = result.data as Array<{ content: string; files: Array<{ content: string }> }>;
      const content = [
        data[0]?.content,
        ...(data[0]?.files ?? []).map((file) => file.content),
      ].join("\n");
      expect(content).toContain(contract.owner);
      expect(content).toContain(contract.insert);
      expect(content).toContain(contract.read);
      expect(content).toContain("chart.setDataSource(values)");
      expect(content).toContain("await chart.remove()");
      for (const stale of contract.stale) expect(content).not.toContain(stale);
    }
  });

  it("bundles the current Facade lookup and cross-Unit Chart workflow", async () => {
    const core = firstContent(await runSkills(["skills", "get", "core", "--json"]));
    const doc = firstContent(await runSkills(["skills", "get", "doc", "--json"]));
    const slide = firstContent(await runSkills(["skills", "get", "slide", "--json"]));
    const embed = firstContent(await runSkills(["skills", "get", "embed", "--json"]));

    expect(core).toContain("queries are not combined as AND");
    expect(core).toContain("`show` accepts one or more exact symbols");
    expect(core).toContain("Do not pass `--unit` to `show`");
    expect(core).toContain("Chart backed by another Unit's Sheet or Base data");
    expect(core).toContain("`export`, `print-pdf`");
    expect(core.match(/print-pdf/g)).toHaveLength(1);
    expect(core).toContain("Base → `base`");
    expect(core).not.toContain("without a `base` alias");
    expect(doc).toContain("`api find` with API-name keywords or identifier fragments");
    expect(doc).toContain("`api show` with exact symbols");
    expect(slide).toContain("`api find` with API-name keywords or identifier fragments");
    expect(slide).toContain("`api show` with exact symbols");
    expect(embed).toContain("Referencing another Unit's data from a Chart");
    expect(embed).toContain("IResourceRefChartDataSourceInput");
    expect(embed).toContain("newChart(...).setSource(ref)");
    expect(embed).toContain("await chart.setDataSource(ref)");
    expect(embed).toContain("RESOURCE_REF_INVALID_UNIT");
    expect(embed).toContain("dataSource.source.kind");
    expect(embed).toContain("Viewer and execute runtimes");
    expect(embed).toContain("screenshot renderer does not currently preload");
    expect(embed).toContain("only by a Chart");
    expect(embed).not.toContain("A headless execute or screenshot may show a placeholder");
  });

  it("bundles Base and Board structured inspection guidance", async () => {
    const baseResult = await runSkills(["skills", "get", "base", "--full", "--json"]);
    const baseData = baseResult.data as Array<{
      content: string;
      files?: Array<{ content: string; path: string }>;
    }>;
    const base = baseData[0]?.content;
    const board = firstContent(await runSkills(["skills", "get", "board", "--json"]));

    expect(base).toContain("`inspect` with target `base`");
    expect(base).toContain("A new Base already contains");
    expect(base).toContain("BaseFieldType.Currency");
    expect(base).toContain("ICardLayoutConfig");
    expect(base).toContain("explicitly `return` record values");
    expect(base).toContain("injects the selected");
    expect(base).toContain("`FBase` as `base`");
    expect(base).not.toContain("const base = api.getBase");
    expect(base).not.toContain("does not inject a `base` variable");
    expect(base).not.toContain("`inspect base` is not supported");
    expect(baseData[0]?.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "references/formulas.md",
          content: expect.stringContaining("Base Formula fields use Excel structured references"),
        }),
      ]),
    );

    expect(board).toContain("`inspect` with target `board`");
    expect(board).toContain("target `board-element` and one or more `id:<element-id>` selectors");
    expect(board).toContain("in `model` mode");
    expect(board).toContain("`routes` plan in rendered mode");
    expect(board).toContain("FBoard.planLayout");
    expect(board).toContain("FBoard.applyLayoutPlan");
    expect(board).toContain("analyses[].plan");
    expect(board).toContain("analyses[].portPlan");
    expect(board).toContain("incomplete");
    expect(board).not.toContain("Native `inspect` is not supported");

    const cliReference = await runSkillsText([
      "skills",
      "read",
      "core",
      "references/files-and-sources.md",
    ]);
    expect(cliReference).toContain("--mode model --json");
    expect(cliReference).toContain("--plan routes --plan-ids edge-a edge-b");
  });

  it("bundles inspection commands accepted by the current parser", async () => {
    const core = firstContent(await runSkills(["skills", "get", "core", "--json"]));
    const sheet = firstContent(await runSkills(["skills", "get", "sheet", "--json"]));
    const slide = firstContent(await runSkills(["skills", "get", "slide", "--json"]));

    expect(core).toContain("--worksheet name:<sheet-name>");
    expect(sheet).toContain(
      "`inspect` with target `range`, range `A1:C9`, and worksheet selector `name:<sheet-name>`",
    );
    expect(sheet).toContain("requires one explicit worksheet selector");
    expect(slide).toContain("target `slide` and selector `index:N`");
    expect(slide).toContain("selector `index:N` or `id:<id>`");
    expect(slide).toContain("Use `inspect` with target `presentation` without a selector");
    expect(slide).not.toContain("inspect presentation --pages");
    expect(slide).not.toContain("`inspect --pages`");
  });
});

function firstContent(result: Record<string, unknown>): string {
  const data = result.data as Array<{ content: string }>;
  const content = data[0]?.content;
  expect(content).toEqual(expect.any(String));
  return content!;
}

async function runSkills(args: readonly string[]): Promise<Record<string, unknown>> {
  return JSON.parse(await runSkillsText(args)) as Record<string, unknown>;
}

async function runSkillsText(args: readonly string[]): Promise<string> {
  let output = "";
  const outputConfiguration: OutputConfiguration = {
    writeErr: () => undefined,
    writeOut: (text) => {
      output += text;
    },
  };
  const program = new Command("officelab-cli").configureOutput(outputConfiguration);
  const command = createSkillsCommand(skillRoot);
  configureOutput(command, outputConfiguration);
  program.addCommand(command);
  await program.parseAsync(args, { from: "user" });
  return output;
}

function configureOutput(command: Command, output: OutputConfiguration): void {
  command.configureOutput(output);
  command.exitOverride();
  for (const child of command.commands) configureOutput(child, output);
}

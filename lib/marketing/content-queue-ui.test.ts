// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketingStudio } from "@/app/hq/marketing/marketing-studio";
import type { MarketingDraft, MarketingQueue } from "./content-queue";

vi.mock("@/components/admin/hq-founder-nav", () => ({ HqFounderNav: () => null }));
vi.mock("@/components/craft/ambient-stage", () => ({ AmbientStage: ({ children }: { children: React.ReactNode }) => children }));
const asset = { source: "field" as const, id: "e2222222-2222-4222-8222-222222222222", label: "Before", mimeType: "image/jpeg" };
const savedRows: MarketingDraft[] = [];
let bodyCalls: Array<Record<string, unknown>>;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });
  savedRows.length = 0; bodyCalls = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => {
    if (!options?.body) {
      const queue: MarketingQueue = { drafts: savedRows, uploads: [], fieldGroups: [{ fieldRecordId: "record", visitDate: "2026-12-26", assets: [asset] }] };
      return Response.json(queue);
    }
    const action = JSON.parse(options.body as string);
    bodyCalls.push(action);
    if (action.action === "create") {
      const draft = { id: action.id, revision: 0, content: action.content, approvedAt: null, updatedAt: "2026-12-29T00:00:00Z" };
      savedRows.splice(0, 1, draft);
      return Response.json({ draft });
    }
    if (action.action === "approve") {
      const draft = { ...savedRows[0], revision: savedRows[0].revision + 1, approvedAt: "2026-12-29T00:00:00Z" };
      savedRows.splice(0, 1, draft);
      return Response.json({ draft });
    }
    if (action.action === "save") {
      const draft = { ...savedRows[0], revision: savedRows[0].revision + 1, approvedAt: null, content: action.content };
      savedRows.splice(0, 1, draft);
      return Response.json({ draft });
    }
    throw new Error("Unexpected action");
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
function button(text: string) {
  const result = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(el => el.textContent?.includes(text));
  if (!result) throw new Error("Button missing: " + text);
  return result;
}
async function click(text: string) { await act(async () => button(text).click()); }
async function fillLabel(label: string, text: string) {
  const control = Array.from(container.querySelectorAll("label")).find(el => el.textContent?.includes(label))?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
  if (!control) throw new Error("Missing input: " + label);
  const proto = control instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(control, text);
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("owner studio workflow", () => {
  it("makes a private draft from real-media references and requires exact saved review before handoff", async () => {
    await act(async () => root.render(createElement(MarketingStudio)));
    await click("Start an ideaBefore & after");
    await fillLabel("Caption for Instagram", "Chico windows, real before and after.");
    await click("Visit 1");
    await click("Select · Before");
    expect(container.querySelector("img")?.getAttribute("src")).toContain("/api/admin/marketing?source=field&id=");
    await click("Save private draft");
    expect(bodyCalls).toHaveLength(1);
    expect(bodyCalls[0]).toMatchObject({ action: "create", content: { media: [{ source: "field", id: asset.id }], captions: { instagram: "Chico windows, real before and after." } } });
    expect(button("Approve for handoff").disabled).toBe(true);
    const checks = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(checks).toHaveLength(3);
    for (const check of checks) await act(async () => check.click());
    expect(button("Approve for handoff").disabled).toBe(false);
    await click("Approve for handoff");
    expect(bodyCalls[1]).toEqual({ action: "approve", id: savedRows[0].id, revision: 0, review: { publicationRights: true, privacyChecked: true, accurateAndFinal: true } });
    expect(container.textContent).toContain("Ready for handoff · Not scheduled / not published");
    await fillLabel("Internal title", "Changed draft");
    expect(button("Approve for handoff").disabled).toBe(true);
    await click("Save private draft");
    expect(bodyCalls[2]).toMatchObject({ action: "save", revision: 1, content: { title: "Changed draft" } });
    expect(button("Approve for handoff").disabled).toBe(true);
    expect(savedRows[0].approvedAt).toBeNull();
    expect(bodyCalls.map(call => call.action)).toEqual(["create", "approve", "save"]);
  });
});

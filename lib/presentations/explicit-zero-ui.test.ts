// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { PresentationEditor } from "@/components/presentations/presentation-editor";
import { createDefaultPresentation } from "./repository";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/admin/api-client", () => ({ getAdminRequestHeaders: () => ({}) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("saves an explicit zero through the presentation editor", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fixture = createDefaultPresentation({ clientName: "Example Customer", homeSqft: 1800 });
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => ({
    ok: true,
    json: async () => ({ presentation: JSON.parse(String(init.body)) }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await React.act(async () => root.render(React.createElement(PresentationEditor, { presentation: fixture })));
    const field = () => Array.from(container.querySelectorAll("label"))
      .find((label) => label.textContent?.includes("Enrollment Savings"))
      ?.querySelector("input");
    if (!field()) {
      const pricing = Array.from(container.querySelectorAll("button[aria-expanded]"))
        .find((button) => /home size & visit rate/i.test(button.textContent ?? ""));
      expect(pricing).toBeDefined();
      await React.act(async () => (pricing as HTMLButtonElement).click());
    }
    const input = field()!;
    expect(Number(input.value)).toBeGreaterThan(0);
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "0");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(field()?.value).toBe("0");
    const save = Array.from(container.querySelectorAll("button"))
      .find((button) => /^save(?: changes| draft)?$/i.test(button.textContent?.trim() ?? ""));
    expect(save).toBeDefined();
    await React.act(async () => save!.click());
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).enrollmentSavings).toBe(0);
    expect(field()?.value).toBe("0");
  } finally {
    await React.act(async () => root.unmount());
    container.remove();
  }
});

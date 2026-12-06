// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestForm } from "@/components/acquisition/request-form";

const { searchParams, transition } = vi.hoisted(() => ({
  searchParams: vi.fn(),
  transition: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useSearchParams: searchParams }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("framer-motion", () => ({ motion: { div: "div", button: "button" } }));
vi.mock("@/components/marketing/ui", () => ({
  AmbientGlow: () => null,
  Eyebrow: "span",
  Reveal: ({ children }: { children: React.ReactNode }) => children,
  easeLuxury: [],
}));
vi.mock("@/components/experience/request-plan-transition", () => ({
  RequestPlanTransition: transition,
}));

afterEach(() => vi.unstubAllGlobals());

async function withSubmission(
  query: string,
  response: Response,
  verify: (container: HTMLElement) => Promise<void> | void,
) {
  searchParams.mockReturnValue(new URLSearchParams(query));
  transition.mockReset().mockImplementation(({ active, onComplete }) =>
    active
      ? createElement("button", { onClick: onComplete }, "Crafting Your Home Care Plan")
      : null,
  );
  const request = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(RequestForm)));
    if (query.includes("gutter-cleaning")) {
      const gutter = [...container.querySelectorAll("button")].find(
        (button) => button.textContent === "Gutter Cleaning",
      );
      expect(gutter?.getAttribute("aria-pressed")).toBe("true");
    }
    // Invoke the form submit handler without hitting a live lead endpoint.
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe("/api/leads");
    expect(request.mock.calls[0][1]?.method).toBe("POST");
    await verify(container);
  } finally {
    await act(async () => root.unmount());
  }
}

describe("public quote request confirmation", () => {
  it("confirms a successful gutter-only request without plan or inspection language", async () => {
    await withSubmission("service=gutter-cleaning", Response.json({}), (container) => {
      expect(container.textContent).toContain("We received your quote request");
      expect(container.textContent).not.toMatch(/home care plan|property inspection/i);
      expect(container.querySelector("form")).toBeNull();
      expect(transition.mock.calls.some(([props]) => props.active)).toBe(false);
    });
  });

  it.each(["membership=quarterly", "service=home-care-memberships"])(
    "preserves the plan transition and confirmation for %s",
    async (query) => {
      await withSubmission(query, Response.json({}), async (container) => {
        const animation = [...container.querySelectorAll("button")].find(
          (button) => button.textContent === "Crafting Your Home Care Plan",
        );
        expect(animation).toBeDefined();
        await act(async () => animation!.click());
        expect(container.textContent).toContain("Your personalized Home Care Plan begins there");
      });
    },
  );

  it("keeps the quote form open on a failed request", async () => {
    await withSubmission(
      "service=gutter-cleaning",
      Response.json({ error: "Please try again" }, { status: 503 }),
      (container) => {
        expect(container.querySelector('[role="alert"]')?.textContent).toBe("Please try again");
        expect(container.querySelector("form")).not.toBeNull();
        expect(container.textContent).not.toContain("We received your quote request");
      },
    );
  });
});

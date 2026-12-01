// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { generateMetadata, generateStaticParams } from "@/app/services/[slug]/page";
import { ServiceDetailPage } from "@/components/marketing/service-detail-page";
import { PUBLIC_SITE_URL } from "@/lib/brand/urls";
import { PUBLIC_SERVICES } from "./public-services";

describe("public service discovery and quote handoff", () => {
  it("only generates one route for each distinct service, not duplicate keyword or city pages", () => {
    const params = generateStaticParams();
    expect(new Set(params.map((entry) => entry.slug)).size).toBe(params.length);
    expect(new Set(PUBLIC_SERVICES.map((entry) => entry.pageTitle)).size).toBe(params.length);
    expect(new Set(PUBLIC_SERVICES.map((entry) => entry.metaDescription)).size).toBe(params.length);
  });

  it.each([
    "window-cleaning",
    "pressure-washing",
    "solar-panel-cleaning",
    "gutter-cleaning",
    "roof-moss-removal",
    "window-screen-repair",
  ])("gives %s customers quote instructions they can complete in Notes", (slug) => {
    const service = PUBLIC_SERVICES.find((entry) => entry.slug === slug);
    expect(service?.pricing?.description).toMatch(/\bNotes\b/);
    const copy = JSON.stringify(service);
    expect(copy).not.toMatch(/\b(?:upload|attach)\b[^.?!]*\b(?:photo|picture)s?\b/i);
    expect(copy).not.toMatch(/\b(?:send|include)\b[^.?!]*\b(?:a photo|photos|pictures)\b/i);
  });

  it.each([
    ["roof-moss-removal", "Schedule the roof work"],
    ["window-screen-repair", "Schedule the rescreening"],
    ["window-cleaning", "Choose one-time or recurring care"],
  ])("renders the right booking step for %s", (slug, heading) => {
    const service = PUBLIC_SERVICES.find((entry) => entry.slug === slug)!;
    const html = renderToStaticMarkup(createElement(ServiceDetailPage, { service }));
    const doc = new DOMParser().parseFromString(html, "text/html");
    const steps = [...doc.querySelectorAll("ol li h3")].map((node) => node.textContent);
    expect(steps.at(-1)).toBe(heading);
    if (slug !== "window-cleaning") {
      expect(steps).not.toContain("Choose one-time or recurring care");
      expect(steps).not.toContain("Review your Home Care Plan");
    }
  });

  it.each(PUBLIC_SERVICES)("renders $slug with one heading, crawlable links, aligned schema and canonical", async (service) => {
    const path = `/services/${service.slug}`;
    const requestPath = `/request?service=${service.slug}`;
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: service.slug }) });
    expect(metadata.alternates?.canonical).toBe(path);
    expect(metadata.openGraph?.url).toBe(path);
    const html = renderToStaticMarkup(createElement(ServiceDetailPage, { service }));
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect([...doc.querySelectorAll("h1")].map((node) => node.textContent)).toEqual([service.headline]);
    expect(doc.querySelector(`a[href="${requestPath}"]`)?.textContent).toMatch(/quote/i);
    expect(doc.querySelector('a[href="/services"]')).not.toBeNull();
    const graph = JSON.parse(doc.querySelector('script[type="application/ld+json"]')!.textContent!)["@graph"];
    expect(graph[0]).toMatchObject({ url: PUBLIC_SITE_URL + path, availableChannel: { serviceUrl: PUBLIC_SITE_URL + requestPath } });
  });
});

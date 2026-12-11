import { z } from "zod";

export const homepagePhotos = [
  { key: "home", path: "/atlas-glass/hero-house-wide.png", name: "Original homepage", alt: "A cared-for Chico home in warm evening light" },
  { key: "morning", path: "/day/morning.jpg", name: "Morning exterior", alt: "Morning exterior from SqueegeeKing’s website photo library" },
  { key: "dusk", path: "/day/hour-dusk.jpg", name: "Dusk exterior", alt: "Dusk exterior from SqueegeeKing’s website photo library" },
] as const;

const line = (max: number) => z.string().trim().min(1).max(max);
export const homepageContentSchema = z.strictObject({
  eyebrow: line(75),
  headline: line(36),
  headlineSecondary: line(44),
  location: line(35),
  tagline: line(115),
  body: line(360),
  quoteLabel: line(35),
  portalLabel: line(40),
  navQuoteLabel: line(25),
  servicesIntro: line(360),
  photo: z.enum(["home", "morning", "dusk"]),
});
export type HomepageContent = z.infer<typeof homepageContentSchema>;
export type HomepageField = keyof HomepageContent;
export const defaultHomepageContent: HomepageContent = {
  eyebrow: "Local window cleaning & exterior home care",
  headline: "Window Cleaning",
  headlineSecondary: "& Exterior Home Care",
  location: "Chico, California",
  tagline: "Never worry about dirty windows again.",
  body: "Interior and exterior window cleaning, gutter cleaning, pressure washing, and solar panel cleaning for Chico homeowners. Book one visit or choose recurring care with HomeAtlas included for members.",
  quoteLabel: "Get your free quote",
  portalLabel: "Explore your member portal",
  navQuoteLabel: "Free quote",
  servicesIntro: "Start with the service you need today. If recurring care makes sense, we shape the rhythm around your property instead of forcing your home into a generic package.",
  photo: "home",
};

export const homepageFieldLabels: Record<HomepageField, string> = {
  eyebrow: "Small line above the title",
  headline: "Main title",
  headlineSecondary: "Second title line",
  location: "Location line",
  tagline: "Tagline",
  body: "Homepage introduction",
  quoteLabel: "Main quote button",
  portalLabel: "Member portal button",
  navQuoteLabel: "Navigation quote button",
  servicesIntro: "Services introduction",
  photo: "Hero photo",
};

export type HomepageEditorState = {
  revision: number;
  draft: HomepageContent;
  published: HomepageContent;
  publishedAt: string | null;
};

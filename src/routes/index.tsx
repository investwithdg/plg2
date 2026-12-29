import { createFileRoute } from "@tanstack/react-router";
import RetroGenerator from "@/components/RetroGenerator";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "PLG — Listing Copy in 30 Seconds" },
      {
        name: "description",
        content:
          "Paste an address or Zillow link. Get FHA-compliant MLS, social, and email copy in 30 seconds. Try free with no account needed (5/mo on SFR, FSBO, ROW + 1 Pro sample), or start a 7-day free Pro or Elite trial.",
      },
      {
        property: "og:title",
        content: "PropertyListingGenerator.com — Listing Copy in 30 Seconds",
      },
      {
        property: "og:description",
        content:
          "The listing tool for agents who value their time. MLS, social, email — researched and compliant — in 30 seconds.",
      },
      { property: "og:url", content: "https://propertylistinggenerator.com" },
    ],
    links: [{ rel: "canonical", href: "https://propertylistinggenerator.com" }],
  }),
  component: Index,
});

function Index() {
  return <RetroGenerator />;
}

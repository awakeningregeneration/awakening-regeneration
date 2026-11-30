import type { Metadata } from "next";
import AboutPageClient from "./AboutPageClient";

const TITLE = "About | Canary Commons";
const DESCRIPTION =
  "Canary Commons is a living map of life-supporting work, founded by Ren Madrone, MSW. Learn how the Commons works, what it offers, and the inquiry behind it.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: {
    canonical: "/about",
  },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/about",
    siteName: "Canary Commons",
    type: "profile",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
  },
};

// Person + Organization structured data, linked via founder/worksFor so
// search engines can associate Ren Madrone, MSW with Canary Commons as
// its founder. Server-rendered here (not in the "use client" content
// component below) so it's present in the initial HTML unconditionally.
const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Person",
      "@id": "https://www.canarycommons.org/about#ren-madrone",
      name: "Ren Madrone",
      honorificSuffix: "MSW",
      jobTitle: "Founder",
      description:
        "Founder and developer of Canary Commons. Background spans social work, independent business ownership, holistic wellbeing, and decades of work supporting human transformation.",
      url: "https://www.canarycommons.org/about",
      worksFor: { "@id": "https://www.canarycommons.org/#organization" },
    },
    {
      "@type": "Organization",
      "@id": "https://www.canarycommons.org/#organization",
      name: "Canary Commons",
      url: "https://www.canarycommons.org",
      founder: { "@id": "https://www.canarycommons.org/about#ren-madrone" },
    },
  ],
};

export default function AboutPage() {
  return (
    <>
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
      />
      <AboutPageClient />
    </>
  );
}

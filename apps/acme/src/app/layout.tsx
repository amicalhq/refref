import type { Metadata } from "next";
import Script from "next/script";
import { refrefConfig } from "@/lib/refref-config";

export const metadata: Metadata = {
  title: "ACME - RefRef demo store",
  description: "A demo store that sends its signups and purchases to RefRef",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body
        style={{ margin: 0, padding: 0, fontFamily: "system-ui, sans-serif" }}
      >
        {children}

        {/* The RefRef landing script exchanges a referral handoff with the API. */}
        <Script
          src={refrefConfig.attributionScriptUrl}
          strategy="afterInteractive"
          data-api-url={refrefConfig.apiUrl}
        />
      </body>
    </html>
  );
}

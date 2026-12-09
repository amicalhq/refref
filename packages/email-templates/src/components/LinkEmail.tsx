import * as React from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";

interface LinkEmailProps {
  preview: string;
  heading: string;
  text: string;
  buttonLabel: string;
  link: string;
  /** The first footer line, for example the expiry of the link. */
  notice: string;
}

/**
 * The layout of an account email with one link: the name of the product, a
 * heading, a text, a button, the link as text, and a footer. Each template
 * of the package uses it. The link signs in or acts for the recipient, so
 * the email asks them not to share it.
 */
export function LinkEmail({
  preview,
  heading,
  text,
  buttonLabel,
  link,
  notice,
}: LinkEmailProps) {
  return (
    <Html>
      <Head>
        <style>
          {`
            @media (prefers-color-scheme: dark) {
              /* Body sets its background on the cell of its table. */
              .dark-bg,
              .dark-bg > table > tbody > tr > td {
                background-color: #18181b !important;
              }
              .dark-container-bg {
                background-color: #27272a !important;
              }
              .dark-text {
                color: #fafafa !important;
              }
              .dark-text-muted {
                color: #a1a1aa !important;
              }
              .dark-border {
                border-color: #3f3f46 !important;
              }
              .dark-button {
                background-color: #fafafa !important;
                color: #18181b !important;
              }
            }
          `}
        </style>
      </Head>
      <Preview>{preview}</Preview>
      <Body
        style={{
          backgroundColor: "#fafafa",
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
          padding: "40px 20px",
        }}
        className="dark-bg"
      >
        <Container
          style={{
            backgroundColor: "#ffffff",
            borderRadius: "12px",
            maxWidth: "600px",
            margin: "0 auto",
            padding: "0",
            overflow: "hidden",
            boxShadow:
              "0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)",
          }}
          className="dark-container-bg dark-border"
        >
          <Section style={{ padding: "40px 40px 32px", textAlign: "center" }}>
            <Text
              style={{
                color: "#18181b",
                fontSize: "20px",
                fontWeight: "700",
                lineHeight: "28px",
                margin: "0",
                textAlign: "center",
              }}
              className="dark-text"
            >
              RefRef
            </Text>
          </Section>

          <Section style={{ padding: "0 40px 40px" }}>
            <Heading
              style={{
                color: "#252525",
                fontSize: "24px",
                fontWeight: "600",
                lineHeight: "32px",
                margin: "0 0 16px",
                textAlign: "center",
              }}
              className="dark-text"
            >
              {heading}
            </Heading>

            <Text
              style={{
                color: "#1f2937",
                fontSize: "16px",
                lineHeight: "24px",
                margin: "0 0 32px",
                textAlign: "center",
              }}
              className="dark-text-muted"
            >
              {text}
            </Text>

            <Section style={{ textAlign: "center", margin: "0 0 32px" }}>
              <Button
                href={link}
                style={{
                  backgroundColor: "#18181b",
                  borderRadius: "8px",
                  color: "#ffffff",
                  display: "inline-block",
                  fontSize: "16px",
                  fontWeight: "600",
                  lineHeight: "24px",
                  padding: "14px 32px",
                  textDecoration: "none",
                  textAlign: "center",
                }}
                className="dark-button"
              >
                {buttonLabel}
              </Button>
            </Section>

            <Text
              style={{
                color: "#8E8E8E",
                fontSize: "14px",
                lineHeight: "20px",
                margin: "0 0 8px",
                textAlign: "center",
              }}
              className="dark-text-muted"
            >
              Or copy and paste this link into your browser:
            </Text>
            <Text
              style={{
                color: "#1f2937",
                fontSize: "13px",
                lineHeight: "20px",
                margin: "0",
                textAlign: "center",
                wordBreak: "break-all",
              }}
              className="dark-text-muted"
            >
              <Link
                href={link}
                style={{ color: "#1f2937", textDecoration: "underline" }}
                className="dark-text-muted"
              >
                {link}
              </Link>
            </Text>
          </Section>

          <Section
            style={{
              borderTop: "1px solid #EBEBEB",
              padding: "32px 40px",
              backgroundColor: "#F8F8F8",
            }}
            className="dark-border dark-bg"
          >
            <Text
              style={{
                color: "#8E8E8E",
                fontSize: "13px",
                lineHeight: "20px",
                margin: "0 0 8px",
                textAlign: "center",
              }}
              className="dark-text-muted"
            >
              {notice}
            </Text>
            <Text
              style={{
                color: "#8E8E8E",
                fontSize: "12px",
                lineHeight: "16px",
                margin: "0",
                textAlign: "center",
              }}
              className="dark-text-muted"
            >
              © {new Date().getFullYear()} RefRef. All rights reserved.
            </Text>
          </Section>
        </Container>

        <Section style={{ padding: "24px 0 0" }}>
          <Text
            style={{
              color: "#8E8E8E",
              fontSize: "12px",
              lineHeight: "16px",
              margin: "0",
              textAlign: "center",
            }}
            className="dark-text-muted"
          >
            This is an automated email from RefRef. Do not share this link with
            anyone.
          </Text>
        </Section>
      </Body>
    </Html>
  );
}

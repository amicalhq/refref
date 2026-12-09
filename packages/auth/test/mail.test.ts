import { describe, expect, it } from "vitest";
import { logEmailSender, mailName } from "../src/mail.js";

describe("mailName", () => {
  it("removes line breaks and control characters, and joins spaces", () => {
    expect(mailName("Acme\r\nBcc: x@evil.test\t Inc ")).toBe(
      "Acme Bcc: x@evil.test Inc",
    );
  });

  it("keeps a name of 60 characters and shortens a longer one", () => {
    const sixty = "a".repeat(60);
    expect(mailName(sixty)).toBe(sixty);
    expect(mailName(`${sixty}b`)).toBe(`${"a".repeat(59)}…`);
  });
});

describe("logEmailSender", () => {
  it("logs the recipient, the subject, and the link, and not the HTML", async () => {
    const logs: { message: string; meta?: Record<string, unknown> }[] = [];
    const send = logEmailSender({
      info: (message, meta) => logs.push({ message, meta }),
    });

    await send("password reset", {
      to: "user@example.com",
      subject: "Reset your RefRef password",
      html: "<p>The rendered email</p>",
      link: "https://auth.example.com/reset-password?token=abc",
    });

    expect(logs).toEqual([
      {
        message: "Email not sent (password reset): open its link from this log",
        meta: {
          to: "user@example.com",
          subject: "Reset your RefRef password",
          link: "https://auth.example.com/reset-password?token=abc",
        },
      },
    ]);
  });
});

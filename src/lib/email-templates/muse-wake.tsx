import * as React from "react";
import { Body, Container, Head, Html, Text } from "@react-email/components";
import { MUSE_WAKE_BODY, MUSE_WAKE_SUBJECT } from "@/lib/muse";
import type { TemplateEntry } from "./registry";

// A bare wake-up signal with no instructions: it takes no data, so no room name or message can reach it.
export function MuseWakeEmail() {
  return (
    <Html lang="en" dir="ltr">
      <Head />
      <Body style={main}>
        <Container style={container}>
          <Text style={text}>{MUSE_WAKE_BODY}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export const template = {
  component: MuseWakeEmail,
  subject: MUSE_WAKE_SUBJECT,
  displayName: "Muse wake-up",
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, sans-serif" };
const container = { padding: "20px 25px" };
const text = { color: "#1f2b12", fontSize: "15px", lineHeight: "24px", margin: "0" };

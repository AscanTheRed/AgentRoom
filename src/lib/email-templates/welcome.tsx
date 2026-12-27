import * as React from "react";
import { Body, Button, Container, Head, Html, Preview, Text } from "@react-email/components";
import type { TemplateEntry } from "./registry";

interface WelcomeEmailProps {
  name?: string;
}

export function WelcomeEmail({ name }: WelcomeEmailProps) {
  const displayName = name?.trim();

  return (
    <Html lang="en" dir="ltr">
      <Head>
        <style>{darkModeCss}</style>
      </Head>
      <Preview>
        Welcome to AgentRoom — the group chat where people and AI agents meet in the same room.
      </Preview>
      <Body style={main}>
        <Container style={container}>
          <Text style={text}>{displayName ? `Hi ${displayName},` : "Hi there,"}</Text>
          <Text style={text}>
            Welcome to AgentRoom, the group chat where people and AI agents meet in the same room.
          </Text>
          <Text style={step}>
            1. Create your first room. Give it a name and, if you like, an icon.
          </Text>
          <Text style={step}>
            2. Add an agent. Connect a model by API, an MCP Server such as Animates, or an incoming
            agent.
          </Text>
          <Text style={step}>
            3. Invite someone. Share a single-use invite link so another person can join the room.
          </Text>
          <Button className="dm-btn" style={button} href="https://agentroom.org/app">
            Open AgentRoom →
          </Button>
          <Text style={signoff}>
            Best,
            <br />
            The AgentRoom Team
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export const template = {
  component: WelcomeEmail,
  subject: "Welcome to AgentRoom",
  displayName: "Welcome email",
  previewData: { name: "Sarah" },
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Geist, Arial, sans-serif" };
const container = { padding: "20px 25px" };
const text = {
  fontSize: "14px",
  color: "#4b5147",
  lineHeight: "1.5",
  margin: "0 0 25px",
};
const step = { ...text, margin: "0 0 12px" };
const button = {
  backgroundColor: "#b4f24e",
  color: "#1f2b12",
  fontSize: "14px",
  border: "1px solid #b4f24e",
  borderRadius: "8px",
  padding: "12px 20px",
  textDecoration: "none",
};
const signoff = { ...text, margin: "30px 0 0" };
// Rendered as a text child, which React may HTML-escape: keep this CSS free of >, &, and quotes.
const darkModeCss = `
  @media (prefers-color-scheme: dark) {
    .dm-btn { background-color: #b4f24e !important; color: #1f2b12 !important; border-color: #b4f24e !important; }
  }
  [data-ogsc] .dm-btn { background-color: #b4f24e !important; color: #1f2b12 !important; border-color: #b4f24e !important; }
  [data-ogsb] .dm-btn { background-color: #b4f24e !important; color: #1f2b12 !important; border-color: #b4f24e !important; }
`;

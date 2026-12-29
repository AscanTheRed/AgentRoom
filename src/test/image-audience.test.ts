import { describe, expect, it } from "vitest";
import {
  canSeeImageDescription,
  hiddenImageLine,
  imageAudienceAtSave,
  imageAudienceHint,
  messageForAgent,
} from "@/lib/image-audience";

const members = [
  { id: "m-red", display_name: "Red", kind: "user" },
  { id: "m-yuki", display_name: "Yuki", kind: "agent" },
  { id: "m-ani", display_name: "Ani", kind: "agent" },
  { id: "m-puk", display_name: "PUK", kind: "external" },
];
const group = { roomKind: "group", members };

describe("image audience at save", () => {
  it("restricts a group image to the @mentioned agents only", () => {
    expect(
      imageAudienceAtSave({
        hasImage: true,
        roomKind: "group",
        body: "@Yuki look",
        mentionedIds: ["m-yuki"],
        members,
      }),
    ).toEqual(["m-yuki"]);
    expect(
      imageAudienceAtSave({
        hasImage: true,
        roomKind: "group",
        body: "@Yuki @Ani @PUK",
        mentionedIds: ["m-yuki", "m-ani", "m-puk"],
        members,
      }),
    ).toEqual(["m-yuki", "m-ani", "m-puk"]);
  });

  it("keeps everyone when there is no mention, @everyone, a 1:1 room, or only a person is mentioned", () => {
    expect(
      imageAudienceAtSave({
        hasImage: true,
        roomKind: "group",
        body: "look",
        mentionedIds: [],
        members,
      }),
    ).toBeNull();
    expect(
      imageAudienceAtSave({
        hasImage: true,
        roomKind: "group",
        body: "@everyone @Yuki",
        mentionedIds: ["m-yuki"],
        members,
      }),
    ).toBeNull();
    expect(
      imageAudienceAtSave({
        hasImage: true,
        roomKind: "direct",
        body: "@Yuki",
        mentionedIds: ["m-yuki"],
        members,
      }),
    ).toBeNull();
    expect(
      imageAudienceAtSave({
        hasImage: true,
        roomKind: "group",
        body: "@Red",
        mentionedIds: ["m-red"],
        members,
      }),
    ).toBeNull();
    expect(
      imageAudienceAtSave({
        hasImage: false,
        roomKind: "group",
        body: "@Yuki",
        mentionedIds: ["m-yuki"],
        members,
      }),
    ).toBeNull();
  });
});

describe("image audience when agents read", () => {
  const restricted = {
    sender_kind: "user",
    sender_name: "Red",
    body: "@Yuki what do you think?",
    image_description: "a small orange cat",
    image_audience_member_ids: ["m-yuki"],
    mention_member_ids: ["m-yuki"],
  };

  it("shows the description only to agents in the audience", () => {
    expect(canSeeImageDescription(restricted, "m-yuki", group)).toBe(true);
    expect(canSeeImageDescription(restricted, "m-ani", group)).toBe(false);
    expect(messageForAgent(restricted, "m-yuki", group)).toBe(restricted);
    expect(messageForAgent(restricted, "m-ani", group)).toEqual({
      ...restricted,
      body: "@Yuki what do you think?\n(Red showed an image to Yuki.)",
      image_description: null,
    });
  });

  it("hides restricted descriptions from summaries and the orchestrator", () => {
    const seen = messageForAgent(restricted, null, group);
    expect(seen.image_description).toBeNull();
    expect(seen.body).toContain("(Red showed an image to Yuki.)");
    expect(seen.body).not.toContain("orange cat");
  });

  it("names several agents and keeps a removed agent restricted", () => {
    const two = { ...restricted, image_audience_member_ids: ["m-yuki", "m-ani"] };
    expect(hiddenImageLine("Red", ["m-yuki", "m-ani"], members)).toBe(
      "(Red showed an image to Yuki and Ani.)",
    );
    expect(messageForAgent(two, "m-puk", group).body).toContain(
      "(Red showed an image to Yuki and Ani.)",
    );
    const removed = { ...restricted, image_audience_member_ids: ["m-gone"] };
    expect(canSeeImageDescription(removed, "m-ani", group)).toBe(false);
    expect(messageForAgent(removed, "m-yuki", group).body).toContain(
      "(Red showed an image to another agent.)",
    );
    expect(imageAudienceHint(removed, group)).toBe("Only another agent can see this");
  });

  it("derives a legacy audience from saved mentions, but not for @everyone or 1:1 rooms", () => {
    const legacy = { ...restricted, image_audience_member_ids: null };
    expect(canSeeImageDescription(legacy, "m-ani", group)).toBe(false);
    expect(canSeeImageDescription(legacy, "m-yuki", group)).toBe(true);
    expect(canSeeImageDescription({ ...legacy, body: "@everyone look" }, "m-ani", group)).toBe(
      true,
    );
    expect(canSeeImageDescription(legacy, "m-ani", { roomKind: "direct", members })).toBe(true);
    expect(
      canSeeImageDescription({ ...legacy, mention_member_ids: ["m-red"] }, "m-ani", group),
    ).toBe(true);
  });

  it("fails closed when the audience column was not loaded", () => {
    const { image_audience_member_ids: _drop, ...missing } = restricted;
    expect(canSeeImageDescription(missing, "m-yuki", group)).toBe(false);
    expect(messageForAgent(missing, "m-yuki", group).image_description).toBeNull();
  });

  it("shows people a small hint only for restricted images", () => {
    expect(imageAudienceHint(restricted, group)).toBe("Only Yuki can see this");
    expect(
      imageAudienceHint({ ...restricted, image_audience_member_ids: ["m-yuki", "m-ani"] }, group),
    ).toBe("Only Yuki and Ani can see this");
    expect(
      imageAudienceHint(
        { ...restricted, image_audience_member_ids: null, mention_member_ids: [] },
        group,
      ),
    ).toBeNull();
  });
});

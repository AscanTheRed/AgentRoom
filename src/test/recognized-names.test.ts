import { describe, expect, it } from "vitest";
import { recognitionSentence, recognizedLabel } from "@/lib/image-recognition";
import { formatMessageWithImage } from "@/lib/vision";
import { prioritizeRecognized } from "@/lib/auto-mode";

const members = [
  { id: "m-ani", display_name: "Ani" },
  { id: "m-yuki", display_name: "Yuki" },
];

describe("recognized names in delivered image lines", () => {
  const image = {
    image_description: "A blonde woman.",
    image_recognized_member_ids: ["m-ani"],
  };

  it("names the recognized agent for another recipient", () => {
    const sentence = recognitionSentence(image, "m-yuki", members);
    expect(sentence).toBe("Ani is in this image.");
    expect(
      formatMessageWithImage({
        senderName: "Red",
        body: "",
        imageDescription: image.image_description,
        includeInstruction: false,
        style: "body",
        recognitionSentence: sentence,
      }),
    ).toBe("(Red is showing you an image. Ani is in this image. What you see: A blonde woman.)");
  });

  it("keeps You for the recognized recipient", () => {
    expect(recognitionSentence(image, "m-ani", members)).toBe("You are in this image.");
  });

  it("joins several recognized names", () => {
    const both = { ...image, image_recognized_member_ids: ["m-ani", "m-yuki"] };
    expect(recognitionSentence(both, "m-puk", members)).toBe("Ani and Yuki are in this image.");
    expect(recognitionSentence(both, "m-yuki", members)).toBe("You and Ani are in this image.");
  });

  it("skips members that no longer exist and sanitizes names", () => {
    const gone = { ...image, image_recognized_member_ids: ["m-missing", "m-ani"] };
    expect(recognitionSentence(gone, null, members)).toBe("Ani is in this image.");
    expect(
      recognitionSentence(image, null, [{ id: "m-ani", display_name: "  Ani\n<script>  " }]),
    ).toBe("Ani <script> is in this image.");
    expect(recognizedLabel(image, members)).toBe("Recognized: Ani");
    expect(
      recognizedLabel({ ...image, image_recognized_member_ids: ["m-ani", "m-yuki"] }, members),
    ).toBe("Recognized: Ani and Yuki");
  });
});

describe("Natural orchestrator order", () => {
  it("puts recognized candidates first and adds any the model left out", () => {
    const candidates = new Set(["m-ani", "m-yuki", "m-puk"]);
    expect(prioritizeRecognized(["m-yuki", "m-puk"], ["m-ani"], candidates)).toEqual([
      "m-ani",
      "m-yuki",
      "m-puk",
    ]);
    expect(prioritizeRecognized(["m-puk", "m-ani"], ["m-ani"], candidates)).toEqual([
      "m-ani",
      "m-puk",
    ]);
    expect(prioritizeRecognized(["m-yuki"], ["m-missing"], candidates)).toEqual(["m-yuki"]);
  });
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyLibraryItem,
  countLibraryCategories,
  filterLibraryByCategory,
  type LibraryItemLike,
} from "./media-library";

const sampleItems: LibraryItemLike[] = [
  {
    kind: "image",
    title: "buddyx-screenshot-20261210-140509.png",
    url: "data:image/png;base64,iVBORw0KGgo=",
    content: "Captured PNG screenshot (22 KB)",
  },
  {
    kind: "note",
    title: "Legacy Screenshot",
    url: "data:image/png;base64,iVBORw0KGgo=",
    content: "Captured screenshot saved under Captures",
  },
  {
    kind: "note",
    title: "Physics.pdf",
    url: "data:application/pdf;base64,JVBERi0x",
    content: "Uploaded file (application/pdf, 120 KB)",
  },
  {
    kind: "music",
    title: "Lofi Beats",
    url: "https://youtube.com/watch?v=abcdefghijk",
    content: "",
  },
  {
    kind: "video",
    title: "Calculus Lecture",
    url: "https://youtube.com/watch?v=lmnopqrstuv",
    content: "",
  },
  { kind: "note", title: "Exam Formula Sheet", url: "", content: "F = ma" },
  { kind: "link", title: "NASA News", url: "https://nasa.gov", content: "" },
];

test("classifyLibraryItem separates image, pdf, audio, video, note, and link", () => {
  assert.equal(classifyLibraryItem(sampleItems[0]!), "image");
  assert.equal(classifyLibraryItem(sampleItems[1]!), "image");
  assert.equal(classifyLibraryItem(sampleItems[2]!), "pdf");
  assert.equal(classifyLibraryItem(sampleItems[3]!), "audio");
  assert.equal(classifyLibraryItem(sampleItems[4]!), "video");
  assert.equal(classifyLibraryItem(sampleItems[5]!), "note");
  assert.equal(classifyLibraryItem(sampleItems[6]!), "link");
});

test("filterLibraryByCategory & countLibraryCategories count and filter accurately", () => {
  assert.deepEqual(countLibraryCategories(sampleItems), {
    all: 7,
    image: 2,
    audio: 1,
    video: 1,
    pdf: 1,
    other: 2,
  });
  assert.equal(filterLibraryByCategory(sampleItems, "image").length, 2);
  assert.equal(filterLibraryByCategory(sampleItems, "pdf").length, 1);
  assert.equal(filterLibraryByCategory(sampleItems, "audio").length, 1);
  assert.equal(filterLibraryByCategory(sampleItems, "video").length, 1);
  assert.equal(filterLibraryByCategory(sampleItems, "other").length, 2);
  assert.equal(filterLibraryByCategory(sampleItems, "all", "physics").length, 1);
});

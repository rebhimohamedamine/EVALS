import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

configure({ testIdAttribute: "data-test" });

// jsdom's Blob implementation doesn't support `.text()`/`.arrayBuffer()`
// (unlike real browsers and Node's own Blob); polyfill via FileReader, which
// jsdom does implement, so download-as-blob code can be tested as written.
if (typeof Blob !== "undefined" && !Blob.prototype.text) {
  Blob.prototype.text = function (this: Blob) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(this);
    });
  };
}

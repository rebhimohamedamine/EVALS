"use client";

import SyntaxHighlighter from "react-syntax-highlighter/dist/esm/prism-light";
import typescript from "react-syntax-highlighter/dist/esm/languages/prism/typescript";

SyntaxHighlighter.registerLanguage("typescript", typescript);

/** Light theme in the dashboard's violet accent — only the tokens this snippet
 *  uses are styled, the rest fall back to the base text color. */
const violetLightTheme = {
  'code[class*="language-"]': {
    color: "#3f3f46",
    background: "none",
    fontFamily: "var(--font-mono), monospace",
  },
  'pre[class*="language-"]': {
    color: "#3f3f46",
    background: "none",
  },
  comment: { color: "#a1a1aa", fontStyle: "italic" },
  punctuation: { color: "#a1a1aa" },
  keyword: { color: "#7c3aed" },
  "class-name": { color: "#6d28d9" },
  function: { color: "#6d28d9" },
  string: { color: "#0f766e" },
  "template-string": { color: "#0f766e" },
  number: { color: "#0f766e" },
  boolean: { color: "#7c3aed" },
  operator: { color: "#a1a1aa" },
  "property-access": { color: "#3f3f46" },
  parameter: { color: "#3f3f46" },
};

export function MetricUsageCodeBlock({ code }: { code: string }) {
  return (
    <SyntaxHighlighter
      language="typescript"
      style={violetLightTheme}
      showLineNumbers
      wrapLongLines
      customStyle={{
        margin: 0,
        padding: "16px",
        background: "transparent",
        fontSize: "12.5px",
        lineHeight: "1.7",
      }}
      lineNumberStyle={{ color: "#d4d4d8", minWidth: "2.25em", userSelect: "none" }}
    >
      {code}
    </SyntaxHighlighter>
  );
}

// Writes the generated schema components and the webhooks section into
// openapi.yaml in its JSON flow style; the package script then formats the
// file with Prettier. The rest of the document is hand-written. The contract
// test fails when they differ.
import { readFileSync, writeFileSync } from "node:fs";
import { parseDocument } from "yaml";
import {
  generatedBodyComponents,
  generatedComponents,
  generatedPaths,
  generatedWebhooks,
} from "./openapi-components.js";

const file = new URL("../openapi.yaml", import.meta.url);
const document = parseDocument(readFileSync(file, "utf8"));
for (const [name, schema] of Object.entries({
  ...generatedComponents,
  ...generatedBodyComponents,
}))
  document.setIn(
    ["components", "schemas", name],
    document.createNode(schema, { flow: true }),
  );
// Catalog routes: each method of each generated path.
for (const [path, methods] of Object.entries(generatedPaths))
  for (const [method, operation] of Object.entries(methods))
    document.setIn(
      ["paths", path, method],
      document.createNode(operation, { aliasDuplicateObjects: false }),
    );
document.set(
  "webhooks",
  document.createNode(generatedWebhooks, { aliasDuplicateObjects: false }),
);
writeFileSync(
  file,
  document.toString({
    lineWidth: 0,
    defaultKeyType: "QUOTE_DOUBLE",
    defaultStringType: "QUOTE_DOUBLE",
  }),
);

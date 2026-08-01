import Ajv from "ajv";

const validator = new Ajv({
  allErrors: true,
  coerceTypes: false,
  jsonPointers: true,
  removeAdditional: false,
  schemaId: "auto",
  useDefaults: false,
  validateSchema: true
});

function containsRemoteReference(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => containsRemoteReference(item));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).some(
      ([key, item]) =>
        (key === "$ref" &&
          typeof item === "string" &&
          !item.startsWith("#")) ||
        containsRemoteReference(item)
    );
  }
  return false;
}

export function validatesLocalJsonSchema(
  schema: unknown,
  value: unknown
): boolean {
  if (
    schema === null ||
    Array.isArray(schema) ||
    typeof schema !== "object" ||
    containsRemoteReference(schema)
  ) {
    return false;
  }
  try {
    return validator.validate(schema, value) === true;
  } catch {
    return false;
  }
}

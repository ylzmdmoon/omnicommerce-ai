-- Preserve a safely detected MIME for rejected content while retaining the
-- closed allow-list for client declarations.
ALTER TABLE "asset_storage_object"
  DROP CONSTRAINT "asset_storage_object_mime_check",
  ADD CONSTRAINT "asset_storage_object_mime_check"
    CHECK (
      "expected_mime" IN (
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/pdf',
        'image/png',
        'image/jpeg'
      )
      AND (
        "actual_mime" IS NULL
        OR (
          length("actual_mime") BETWEEN 3 AND 255
          AND "actual_mime" ~ '^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$'
        )
      )
    );

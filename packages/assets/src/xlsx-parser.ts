import { createHash } from "node:crypto";

import ExcelJS from "exceljs";
import yauzl, { type Entry, type ZipFile } from "yauzl";

const REQUIRED_HEADERS = [
  "candidate_type",
  "candidate_key",
  "payload_json"
] as const;
const CANDIDATE_TYPES = new Set([
  "PRODUCT_FAMILY",
  "PRODUCT_MODEL",
  "PRODUCT_VARIANT",
  "TRADE_ITEM"
]);
const MAX_ARCHIVE_ENTRIES = 10_000;
const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 100;

export interface ParsedCandidateRow {
  rowNumber: number;
  candidateType:
    | "PRODUCT_FAMILY"
    | "PRODUCT_MODEL"
    | "PRODUCT_VARIANT"
    | "TRADE_ITEM";
  candidateKey: string;
  payload: Record<string, unknown>;
  sourceHash: string;
}

export interface ParsedInvalidRow {
  rowNumber: number;
  code: string;
  message: string;
  sourceHash: string;
}

export interface ParsedCandidateWorkbook {
  sheetName: "Candidates";
  validRows: ParsedCandidateRow[];
  invalidRows: ParsedInvalidRow[];
}

export class WorkbookValidationError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "WorkbookValidationError";
  }
}

function sourceHash(values: readonly string[]): string {
  return createHash("sha256")
    .update(JSON.stringify(values))
    .digest("hex");
}

function unsafeEntryName(name: string): boolean {
  const normalized = name.replaceAll("\\", "/");
  return (
    normalized.startsWith("/") ||
    /^[A-Za-z]:\//u.test(normalized) ||
    normalized.split("/").includes("..")
  );
}

function readEntry(
  zipfile: ZipFile,
  entry: Entry,
  maximumBytes = 2 * 1024 * 1024
): Promise<string> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (error, stream) => {
      if (error !== null || stream === undefined) {
        reject(error ?? new Error("ZIP_ENTRY_STREAM_MISSING"));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maximumBytes) {
          stream.destroy(
            new WorkbookValidationError(
              "INVALID_XLSX",
              "An XLSX control part exceeds the safe size limit."
            )
          );
          return;
        }
        chunks.push(Buffer.from(chunk));
      });
      stream.on("error", reject);
      stream.on("end", () =>
        resolve(Buffer.concat(chunks).toString("utf8"))
      );
    });
  });
}

export function inspectXlsxStructure(bytes: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(
      bytes,
      { lazyEntries: true, validateEntrySizes: true },
      (openError: Error | null, zipfile?: ZipFile) => {
        if (openError !== null || zipfile === undefined) {
          reject(
            new WorkbookValidationError(
              "INVALID_XLSX",
              "The upload is not a valid XLSX archive."
            )
          );
          return;
        }
        let entries = 0;
        let totalUncompressed = 0;
        const names = new Set<string>();
        const controlParts = new Map<string, string>();
        let settled = false;
        const fail = (error: Error): void => {
          if (!settled) {
            settled = true;
            zipfile.close();
            reject(error);
          }
        };
        zipfile.on("error", (error) =>
          fail(
            error instanceof WorkbookValidationError
              ? error
              : new WorkbookValidationError(
                  "UNSAFE_XLSX",
                  "The XLSX archive contains an unsafe entry."
                )
          )
        );
        zipfile.on("entry", (entry: Entry) => {
          entries += 1;
          totalUncompressed += entry.uncompressedSize;
          if (
            entries > MAX_ARCHIVE_ENTRIES ||
            entry.uncompressedSize > MAX_ENTRY_BYTES ||
            totalUncompressed > MAX_UNCOMPRESSED_BYTES ||
            (entry.uncompressedSize > 0 &&
              entry.uncompressedSize / Math.max(1, entry.compressedSize) >
                MAX_COMPRESSION_RATIO)
          ) {
            fail(
              new WorkbookValidationError(
                "INVALID_XLSX",
                "The XLSX archive exceeds safe structural limits."
              )
            );
            return;
          }
          if ((entry.generalPurposeBitFlag & 0x1) !== 0) {
            fail(
              new WorkbookValidationError(
                "PASSWORD_PROTECTED",
                "Password-protected workbooks are not allowed."
              )
            );
            return;
          }
          const name = entry.fileName.replaceAll("\\", "/");
          if (unsafeEntryName(entry.fileName)) {
            fail(
              new WorkbookValidationError(
                "UNSAFE_XLSX",
                "Absolute and parent-relative archive paths are not allowed."
              )
            );
            return;
          }
          if (names.has(name)) {
            fail(
              new WorkbookValidationError(
                "UNSAFE_XLSX",
                "Duplicate XLSX archive entry names are not allowed."
              )
            );
            return;
          }
          names.add(name);
          if (
            name.toLowerCase().endsWith("vbaproject.bin") ||
            name.toLowerCase().startsWith("xl/externallinks/")
          ) {
            fail(
              new WorkbookValidationError(
                "UNSAFE_XLSX",
                "Macros and external links are not allowed."
              )
            );
            return;
          }
          if (
            name === "[Content_Types].xml" ||
            name === "_rels/.rels" ||
            name.toLowerCase().endsWith(".rels")
          ) {
            void readEntry(zipfile, entry)
              .then((text) => {
                controlParts.set(name, text);
                zipfile.readEntry();
              })
              .catch(fail);
            return;
          }
          zipfile.readEntry();
        });
        zipfile.on("end", () => {
          if (settled) {
            return;
          }
          settled = true;
          const contentTypes = controlParts.get("[Content_Types].xml") ?? "";
          const rootRelationships = controlParts.get("_rels/.rels") ?? "";
          const workbookRelationships =
            controlParts.get("xl/_rels/workbook.xml.rels") ?? "";
          const worksheetExists = [...names].some((name) =>
            /^xl\/worksheets\/[^/]+\.xml$/u.test(name)
          );
          const hasExternalRelationship = [...controlParts.entries()].some(
            ([name, text]) =>
              name.toLowerCase().endsWith(".rels") &&
              /TargetMode\s*=\s*["']External["']/iu.test(text)
          );
          if (hasExternalRelationship) {
            reject(
              new WorkbookValidationError(
                "UNSAFE_XLSX",
                "External OOXML relationships are not allowed."
              )
            );
            return;
          }
          if (
            !names.has("xl/workbook.xml") ||
            !names.has("_rels/.rels") ||
            !names.has("xl/_rels/workbook.xml.rels") ||
            !worksheetExists ||
            !contentTypes.includes(
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
            ) ||
            !rootRelationships.includes("officeDocument") ||
            !rootRelationships.includes("xl/workbook.xml") ||
            !workbookRelationships.includes("/worksheet")
          ) {
            reject(
              new WorkbookValidationError(
                "INVALID_XLSX",
                "Required XLSX parts are missing."
              )
            );
            return;
          }
          resolve();
        });
        zipfile.readEntry();
      }
    );
  });
}

function cellText(cell: ExcelJS.Cell): string {
  if (cell.type === ExcelJS.ValueType.Formula) {
    throw new WorkbookValidationError(
      "FORMULA_NOT_ALLOWED",
      "Formulas are not allowed in import workbooks."
    );
  }
  const text = cell.text;
  if (text.length > 32_768) {
    throw new WorkbookValidationError(
      "CELL_TOO_LONG",
      "A text cell exceeds 32768 characters."
    );
  }
  return text;
}

export async function parseCandidatesWorkbook(
  bytes: Buffer
): Promise<ParsedCandidateWorkbook> {
  if (bytes.length > 5 * 1024 * 1024) {
    throw new WorkbookValidationError(
      "FILE_TOO_LARGE",
      "Excel imports may not exceed 5 MiB."
    );
  }
  await inspectXlsxStructure(bytes);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  if (workbook.worksheets.length > 10) {
    throw new WorkbookValidationError(
      "TOO_MANY_SHEETS",
      "A workbook may contain at most 10 sheets."
    );
  }
  for (const worksheet of workbook.worksheets) {
    if (worksheet.columnCount > 100) {
      throw new WorkbookValidationError(
        "TOO_MANY_COLUMNS",
        "Every worksheet may contain at most 100 columns."
      );
    }
    worksheet.eachRow((row) => {
      row.eachCell((cell) => {
        cellText(cell);
      });
    });
  }
  const sheet = workbook.getWorksheet("Candidates");
  if (sheet === undefined) {
    throw new WorkbookValidationError(
      "CANDIDATES_SHEET_REQUIRED",
      "The workbook must contain a Candidates sheet."
    );
  }
  if (sheet.columnCount > 100) {
    throw new WorkbookValidationError(
      "TOO_MANY_COLUMNS",
      "A sheet may contain at most 100 columns."
    );
  }
  if (sheet.rowCount - 1 > 5_000) {
    throw new WorkbookValidationError(
      "TOO_MANY_ROWS",
      "A workbook may contain at most 5000 data rows."
    );
  }
  const headers = REQUIRED_HEADERS.map((_, index) =>
    cellText(sheet.getRow(1).getCell(index + 1)).trim()
  );
  if (headers.some((header, index) => header !== REQUIRED_HEADERS[index])) {
    throw new WorkbookValidationError(
      "INVALID_HEADERS",
      "Candidates headers must be candidate_type, candidate_key, payload_json."
    );
  }

  const validRows: ParsedCandidateRow[] = [];
  const invalidRows: ParsedInvalidRow[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const values = [1, 2, 3].map((column) => cellText(row.getCell(column)));
    if (values.every((value) => value.trim() === "")) {
      continue;
    }
    const hash = sourceHash(values);
    const candidateType = values[0]?.trim() ?? "";
    const candidateKey = values[1]?.normalize("NFKC").trim() ?? "";
    const payloadJson = values[2]?.trim() ?? "";
    if (!CANDIDATE_TYPES.has(candidateType)) {
      invalidRows.push({
        rowNumber,
        code: "INVALID_CANDIDATE_TYPE",
        message: "candidate_type is not allowed.",
        sourceHash: hash
      });
      continue;
    }
    if (candidateKey.length < 1 || candidateKey.length > 128) {
      invalidRows.push({
        rowNumber,
        code: "INVALID_CANDIDATE_KEY",
        message: "candidate_key must contain 1-128 characters.",
        sourceHash: hash
      });
      continue;
    }
    try {
      const payload: unknown = JSON.parse(payloadJson);
      if (
        payload === null ||
        typeof payload !== "object" ||
        Array.isArray(payload)
      ) {
        throw new Error("payload is not an object");
      }
      validRows.push({
        rowNumber,
        candidateType:
          candidateType as ParsedCandidateRow["candidateType"],
        candidateKey,
        payload: payload as Record<string, unknown>,
        sourceHash: hash
      });
    } catch {
      invalidRows.push({
        rowNumber,
        code: "INVALID_PAYLOAD_JSON",
        message: "payload_json must be a JSON object.",
        sourceHash: hash
      });
    }
  }
  return { sheetName: "Candidates", validRows, invalidRows };
}

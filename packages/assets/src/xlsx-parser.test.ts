import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import {
  parseCandidatesWorkbook,
  WorkbookValidationError
} from "./xlsx-parser.js";

async function workbookBytes(
  rows: Array<[unknown, unknown, unknown]>,
  configure?: (sheet: ExcelJS.Worksheet) => void
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Candidates");
  sheet.addRow(["candidate_type", "candidate_key", "payload_json"]);
  for (const row of rows) {
    sheet.addRow(row);
  }
  configure?.(sheet);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function duplicateFirstZipEntry(bytes: Buffer): Buffer {
  const endSignature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const endOffset = bytes.lastIndexOf(endSignature);
  if (endOffset < 0) {
    throw new Error("ZIP_END_RECORD_MISSING");
  }
  const centralOffset = bytes.readUInt32LE(endOffset + 16);
  const centralSize = bytes.readUInt32LE(endOffset + 12);
  const entryCount = bytes.readUInt16LE(endOffset + 10);

  const localNameLength = bytes.readUInt16LE(26);
  const localExtraLength = bytes.readUInt16LE(28);
  const localCompressedSize = bytes.readUInt32LE(18);
  const localLength =
    30 + localNameLength + localExtraLength + localCompressedSize;
  const duplicateLocal = Buffer.from(bytes.subarray(0, localLength));

  const centralNameLength = bytes.readUInt16LE(centralOffset + 28);
  const centralExtraLength = bytes.readUInt16LE(centralOffset + 30);
  const centralCommentLength = bytes.readUInt16LE(centralOffset + 32);
  const centralEntryLength =
    46 + centralNameLength + centralExtraLength + centralCommentLength;
  const duplicateCentral = Buffer.from(
    bytes.subarray(centralOffset, centralOffset + centralEntryLength)
  );
  duplicateCentral.writeUInt32LE(centralOffset, 42);

  const end = Buffer.from(bytes.subarray(endOffset));
  end.writeUInt16LE(entryCount + 1, 8);
  end.writeUInt16LE(entryCount + 1, 10);
  end.writeUInt32LE(centralSize + centralEntryLength, 12);
  end.writeUInt32LE(centralOffset + duplicateLocal.length, 16);

  return Buffer.concat([
    bytes.subarray(0, centralOffset),
    duplicateLocal,
    bytes.subarray(centralOffset, endOffset),
    duplicateCentral,
    end
  ]);
}

describe("Candidates XLSX parser", () => {
  it("separates valid candidates from invalid rows", async () => {
    const parsed = await parseCandidatesWorkbook(
      await workbookBytes([
        ["PRODUCT_MODEL", "MODEL-1", '{"name":"Synthetic"}'],
        ["TRADE_ITEM", "ITEM-1", "[]"],
        ["UNKNOWN", "UNKNOWN-1", "{}"]
      ])
    );

    expect(parsed.validRows).toHaveLength(1);
    expect(parsed.validRows[0]).toMatchObject({
      rowNumber: 2,
      candidateType: "PRODUCT_MODEL",
      candidateKey: "MODEL-1",
      payload: { name: "Synthetic" }
    });
    expect(parsed.invalidRows.map(({ code }) => code)).toEqual([
      "INVALID_PAYLOAD_JSON",
      "INVALID_CANDIDATE_TYPE"
    ]);
  });

  it("rejects formulas before interpreting their cached value", async () => {
    const bytes = await workbookBytes(
      [["PRODUCT_MODEL", "MODEL-1", "{}"]],
      (sheet) => {
        sheet.getCell("C2").value = {
          formula: "\"{}\"",
          result: "{}"
        };
      }
    );

    await expect(parseCandidatesWorkbook(bytes)).rejects.toMatchObject({
      name: "WorkbookValidationError",
      code: "FORMULA_NOT_ALLOWED"
    } satisfies Partial<WorkbookValidationError>);
  });

  it("rejects a formula hidden outside the Candidates sheet", async () => {
    const workbook = new ExcelJS.Workbook();
    const candidates = workbook.addWorksheet("Candidates");
    candidates.addRow(["candidate_type", "candidate_key", "payload_json"]);
    candidates.addRow(["PRODUCT_MODEL", "MODEL-1", "{}"]);
    const hidden = workbook.addWorksheet("Hidden");
    hidden.state = "hidden";
    hidden.getCell("A1").value = { formula: "1+1", result: 2 };

    await expect(
      parseCandidatesWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()))
    ).rejects.toMatchObject({ code: "FORMULA_NOT_ALLOWED" });
  });

  it("rejects external relationships from any OOXML .rels part", async () => {
    const archive = await JSZip.loadAsync(
      await workbookBytes([["PRODUCT_MODEL", "MODEL-1", "{}"]])
    );
    archive.file(
      "xl/worksheets/_rels/sheet1.xml.rels",
      `<?xml version="1.0" encoding="UTF-8"?>
       <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
         <Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.invalid" TargetMode="External"/>
       </Relationships>`
    );
    await expect(
      parseCandidatesWorkbook(
        await archive.generateAsync({ type: "nodebuffer" })
      )
    ).rejects.toMatchObject({ code: "UNSAFE_XLSX" });
  });

  it("enforces the column limit on every worksheet", async () => {
    const workbook = new ExcelJS.Workbook();
    const candidates = workbook.addWorksheet("Candidates");
    candidates.addRow(["candidate_type", "candidate_key", "payload_json"]);
    candidates.addRow(["PRODUCT_MODEL", "MODEL-1", "{}"]);
    const other = workbook.addWorksheet("Other");
    other.getCell(1, 101).value = "outside the allowed boundary";
    await expect(
      parseCandidatesWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()))
    ).rejects.toMatchObject({ code: "TOO_MANY_COLUMNS" });
  });

  it("rejects duplicate ZIP entry names", async () => {
    const bytes = await workbookBytes([
      ["PRODUCT_MODEL", "MODEL-1", "{}"]
    ]);
    await expect(
      parseCandidatesWorkbook(duplicateFirstZipEntry(bytes))
    ).rejects.toMatchObject({ code: "UNSAFE_XLSX" });
  });

  it("rejects a workbook without the locked Candidates sheet", async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Other");
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());

    await expect(parseCandidatesWorkbook(bytes)).rejects.toMatchObject({
      code: "CANDIDATES_SHEET_REQUIRED"
    });
  });

  it("rejects ordinary ZIPs and missing OOXML relationship parts", async () => {
    const ordinary = new JSZip();
    ordinary.file("readme.txt", "not a spreadsheet");
    await expect(
      parseCandidatesWorkbook(
        await ordinary.generateAsync({ type: "nodebuffer" })
      )
    ).rejects.toMatchObject({ code: "INVALID_XLSX" });

    const incomplete = new JSZip();
    incomplete.file(
      "[Content_Types].xml",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
    );
    incomplete.file("xl/workbook.xml", "<workbook/>");
    await expect(
      parseCandidatesWorkbook(
        await incomplete.generateAsync({ type: "nodebuffer" })
      )
    ).rejects.toMatchObject({ code: "INVALID_XLSX" });
  });

  it("rejects macro, external-link, traversal, encrypted and zip-bomb structures", async () => {
    const samples: Array<{ path: string; content: string }> = [
      { path: "xl/vbaProject.bin", content: "macro" },
      { path: "xl/externalLinks/externalLink1.xml", content: "external" },
      { path: "../escape.xml", content: "escape" }
    ];
    for (const sample of samples) {
      const zip = new JSZip();
      zip.file(sample.path, sample.content);
      await expect(
        parseCandidatesWorkbook(await zip.generateAsync({ type: "nodebuffer" }))
      ).rejects.toBeInstanceOf(WorkbookValidationError);
    }

    const bomb = new JSZip();
    bomb.file("xl/workbook.xml", "0".repeat(2 * 1024 * 1024));
    await expect(
      parseCandidatesWorkbook(
        await bomb.generateAsync({
          type: "nodebuffer",
          compression: "DEFLATE",
          compressionOptions: { level: 9 }
        })
      )
    ).rejects.toMatchObject({ code: "INVALID_XLSX" });
  });
});

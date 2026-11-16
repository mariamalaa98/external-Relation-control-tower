import { getClient } from "@microsoft/power-apps/data";
import { dataSourcesInfo } from "../../.power/schemas/appschemas/dataSourcesInfo";
import { MicrosoftDataverseService } from "../generated/services/MicrosoftDataverseService";
import { DATA_ENVIRONMENT } from "./environments";

/** Marks notes this app created, so download can find the latest file for a row. */
const NOTE_SUBJECT = "ERCfile";
/** Live org. The Code App itself is hosted in another environment. */
const ORGANIZATION = DATA_ENVIRONMENT.url.replace(/\/$/, "");
/** Dataverse accepts file blocks up to 4 MB. */
const FILE_BLOCK_BYTES = 3_500_000;

function fromBase64(value: string) {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function rowsOf(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  if (data && typeof data === "object" && Array.isArray((data as { value?: unknown }).value)) {
    return (data as { value: Record<string, unknown>[] }).value;
  }
  return [];
}

function resultMessage(result: { error?: unknown } | undefined, fallback: string) {
  const error = result?.error;
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error && (error as { message?: unknown }).message) {
    return String((error as { message?: unknown }).message);
  }
  return fallback;
}

export function fileNameKey(recordId: string, attribute: string) {
  return `${recordId.replace(/[{}]/g, "").toLowerCase()}|${attribute}`;
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function actionRecord(data: unknown): Record<string, unknown> {
  if (typeof data === "string") {
    try {
      const parsed = JSON.parse(data) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* Keep the fallback below when Dataverse returns plain text. */
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  return data as Record<string, unknown>;
}

async function columnFileName(entitySetName: string, id: string, attribute: string) {
  try {
    const result = await getClient(dataSourcesInfo).retrieveRecordAsync<Record<string, unknown>>(
      entitySetName,
      id,
      { select: [`${attribute}_name`] },
    );
    return String((result?.data || {})[`${attribute}_name`] || "").trim();
  } catch {
    return "";
  }
}

async function fileSaved(entitySetName: string, id: string, attribute: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const result = await getClient(dataSourcesInfo).downloadFileFromRecord(entitySetName, id, attribute);
      const bytes = result?.data instanceof Uint8Array ? result.data : undefined;
      if (bytes?.byteLength) return true;
    } catch {
      /* Retry because file metadata can lag for a short time after upload. */
    }
    if (attempt < 4) await delay(800);
  }
  return false;
}

function continuationToken(data: Record<string, unknown>): string {
  function scan(value: unknown): string {
    if (!value) return "";
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) return "";
      try {
        return scan(JSON.parse(text) as unknown);
      } catch {
        return "";
      }
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        const token = scan(item);
        if (token) return token;
      }
      return "";
    }
    if (typeof value === "object") {
      const row = value as Record<string, unknown>;
      for (const [key, item] of Object.entries(row)) {
        if (key.toLowerCase() === "filecontinuationtoken" && typeof item === "string" && item.trim()) {
          return item;
        }
      }
      for (const item of Object.values(row)) {
        const token = scan(item);
        if (token) return token;
      }
    }
    return "";
  }
  return scan(data);
}

/**
 * Errors Dataverse returns for a row that was created a moment ago, or for a
 * short platform hiccup. 0x80040216 is the generic "An unexpected error
 * occurred" code. Wait and try again before using another upload method.
 */
function transientError(message: string) {
  const text = message.toLowerCase();
  return text.includes("does not exist")
    || text.includes("not found")
    || text.includes("no object")
    || text.includes("0x80040216")
    || text.includes("unexpected error");
}

function errorText(err: unknown) {
  if (err instanceof Error) return err.message;
  return typeof err === "string" ? err : JSON.stringify(err);
}

/** The connector returns the Dataverse body as text: show only its message. */
function readable(message: string) {
  try {
    const body = JSON.parse(message) as { error?: { code?: string; message?: string } };
    if (body?.error?.message) return body.error.code ? `${body.error.message} (${body.error.code})` : body.error.message;
  } catch { /* plain text */ }
  return message;
}

async function unboundFileAction(actionName: string, item: Record<string, unknown>) {
  return MicrosoftDataverseService.PerformUnboundActionWithOrganization(ORGANIZATION, actionName, item);
}

/**
 * Write the file onto the saved row's file column in Live.
 * A file column cannot be set on the create payload, so the row is created
 * first and the file is written to it afterwards.
 *
 * Order:
 * 1. File blocks (InitializeFileBlocksUpload / UploadBlock / Commit), retried
 *    while Dataverse still treats the new row as not ready.
 * 2. Direct file upload (connector in the Code App, Web API in the web
 *    resource), retried once.
 * Each step is checked by reading the bytes back. The call fails only when
 * every step failed, and the error lists what each step returned.
 */
export async function uploadDataverseFileColumn(input: {
  entityLogicalName: string;
  entitySetName: string;
  recordId: string;
  attribute: string;
  file: File;
}) {
  const id = input.recordId.replace(/[{}]/g, "");
  const bytes = new Uint8Array(await input.file.arrayBuffer());
  if (!bytes.byteLength) throw new Error("The selected file is empty.");
  const problems: string[] = [];

  try {
    const blocked = await uploadWithFileBlocks(input, id, bytes);
    if (blocked) {
      if (await fileSaved(input.entitySetName, id, input.attribute) && await columnFileName(input.entitySetName, id, input.attribute)) return;
      problems.push("File blocks: committed, but the file name is not on the column");
    }
  } catch (err) {
    problems.push(`File blocks: ${readable(errorText(err))}`);
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const uploaded = await getClient(dataSourcesInfo).uploadFileToRecord(input.entitySetName, id, input.attribute, input.file.name, bytes);
      if (uploaded?.success === false) throw new Error(resultMessage(uploaded, "File was not saved on the record"));
      if (await fileSaved(input.entitySetName, id, input.attribute) && await columnFileName(input.entitySetName, id, input.attribute)) return;
      problems.push("Direct upload: accepted, but the file name is not on the column");
    } catch (err) {
      problems.push(`Direct upload: ${readable(errorText(err))}`);
    }
    if (attempt === 0) await delay(1500);
  }

  throw new Error([...new Set(problems)].join(" | "));
}

async function uploadWithFileBlocks(
  input: { entityLogicalName: string; attribute: string; file: File },
  id: string,
  bytes: Uint8Array,
) {
  let last = "The file upload could not start";
  for (let attempt = 0; attempt < 5; attempt++) {
    const started = await unboundFileAction("InitializeFileBlocksUpload", {
      Target: {
        "@odata.type": `Microsoft.Dynamics.CRM.${input.entityLogicalName}`,
        [`${input.entityLogicalName}id`]: id,
      },
      FileAttributeName: input.attribute,
      FileName: input.file.name,
    });
    const token = continuationToken(actionRecord(started?.data));
    if (token) {
      await sendFileBlocks(token, input.file, bytes);
      return true;
    }
    // No token without an error: this host cannot run file-block actions
    // (for example the web resource). Use the direct upload instead.
    if (started?.success !== false) return false;
    last = resultMessage(started, "Dataverse did not return a file upload token");
    if (transientError(last) && attempt < 4) {
      await delay(1500);
      continue;
    }
    throw new Error(last);
  }
  throw new Error(last);
}

async function sendFileBlocks(token: string, file: File, bytes: Uint8Array) {
  const blockList: string[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += FILE_BLOCK_BYTES) {
    const blockId = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
    blockList.push(blockId);
    const chunk = bytes.subarray(offset, offset + FILE_BLOCK_BYTES);
    const uploaded = await unboundFileAction("UploadBlock", {
      BlockId: blockId,
      BlockData: bytesToBase64(chunk),
      FileContinuationToken: token,
    });
    if (uploaded?.success === false) throw new Error(resultMessage(uploaded, "A file block was not saved"));
  }
  const committed = await unboundFileAction("CommitFileBlocksUpload", {
    FileContinuationToken: token,
    BlockList: blockList,
    FileName: file.name,
    MimeType: file.type || "application/octet-stream",
  });
  if (committed?.success === false) throw new Error(resultMessage(committed, "The file was not committed to the record"));
}

export async function loadSavedFileNames(): Promise<Record<string, string>> {
  const listed = await getClient(dataSourcesInfo).retrieveMultipleRecordsAsync<Record<string, unknown>>("annotations", {
    select: ["filename", "notetext", "_objectid_value"],
    filter: `subject eq '${NOTE_SUBJECT}' and filename ne null`,
    orderBy: ["createdon desc"],
    top: 500,
  });
  const names: Record<string, string> = {};
  for (const row of rowsOf(listed?.data)) {
    const objectId = String(row._objectid_value || "");
    const attribute = String(row.notetext || "");
    const name = String(row.filename || "");
    if (!objectId || !attribute || !name) continue;
    const key = fileNameKey(objectId, attribute);
    if (!names[key]) names[key] = name;
  }
  return names;
}

export async function downloadDataverseAttachedFile(input: {
  entitySetName: string;
  recordId: string;
  attribute: string;
  fallbackName?: string;
}) {
  const id = input.recordId.replace(/[{}]/g, "");
  const client = getClient(dataSourcesInfo);
  const listed = await client.retrieveMultipleRecordsAsync<Record<string, unknown>>("annotations", {
    select: ["annotationid", "filename"],
    filter: `_objectid_value eq ${id} and subject eq '${NOTE_SUBJECT}' and notetext eq '${input.attribute}'`,
    orderBy: ["createdon desc"],
    top: 1,
  });
  const note = rowsOf(listed?.data)[0];
  const noteId = note ? String(note.annotationid || "") : "";
  if (noteId) {
    const got = await client.retrieveRecordAsync<Record<string, unknown>>("annotations", noteId, {
      select: ["filename", "documentbody"],
    });
    const row = (got?.data || {}) as Record<string, unknown>;
    const body = String(row.documentbody || "");
    if (body) {
      return {
        name: String(row.filename || note?.filename || input.fallbackName || "document"),
        bytes: fromBase64(body),
      };
    }
  }
  try {
    const file = await client.downloadFileFromRecord(input.entitySetName, id, input.attribute);
    const bytes = file?.data instanceof Uint8Array ? file.data : undefined;
    if (bytes?.byteLength) return { name: input.fallbackName || "document", bytes };
  } catch {
    /* The file column is empty. */
  }
  throw new Error("No file is saved on this record");
}

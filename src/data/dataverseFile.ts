import { getClient } from "@microsoft/power-apps/data";
import { dataSourcesInfo } from "../../.power/schemas/appschemas/dataSourcesInfo";

/** Marks notes this app created, so download can find the latest file for a row. */
const NOTE_SUBJECT = "ERCfile";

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
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error && (error as { message?: unknown }).message) {
    return String((error as { message?: unknown }).message);
  }
  return fallback;
}

export function fileNameKey(recordId: string, attribute: string) {
  return `${recordId.replace(/[{}]/g, "").toLowerCase()}|${attribute}`;
}

/**
 * Write the file onto the saved row's file column.
 * Notes cannot hold this file: the connector drops the regarding value.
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
  const uploaded = await getClient(dataSourcesInfo).uploadFileToRecord(input.entitySetName, id, input.attribute, input.file.name, bytes);
  if (uploaded?.success === false) throw new Error(resultMessage(uploaded, "File was not saved on the record"));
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

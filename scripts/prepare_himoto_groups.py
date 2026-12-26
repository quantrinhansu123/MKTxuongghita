"""Extract Facebook groups from the supplied XLSX without modifying it.

Produces a reviewable, idempotent SQL import. It does not contact Facebook or
write to Supabase; execute the generated SQL in the project's SQL Editor.
Uses only the Python standard library (including for XLSX hyperlinks).
"""

import argparse
import json
import posixpath
import re
import uuid
import zipfile
from pathlib import Path
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree as ET


NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
GROUP_SHEET = "Nh\u00f3m FB"


def canonical_group_link(value):
    try:
        parsed = urlsplit(str(value or "").strip())
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https"):
        return None
    if (parsed.hostname or "").lower() not in {
        "facebook.com", "www.facebook.com", "m.facebook.com", "mbasic.facebook.com"
    }:
        return None
    match = re.fullmatch(r"/groups/([A-Za-z0-9._-]+)/?", unquote(parsed.path))
    if not match or match.group(1).lower() in {"feed", "discover", "joins", "create"}:
        return None
    target = match.group(1)
    return "https://www.facebook.com/groups/" + target + "/", target


def sheet_rows(source):
    with zipfile.ZipFile(source) as book:
        strings = []
        if "xl/sharedStrings.xml" in book.namelist():
            root = ET.fromstring(book.read("xl/sharedStrings.xml"))
            strings = ["".join(t.text or "" for t in item.findall(".//m:t", NS))
                       for item in root.findall("m:si", NS)]
        relations = {r.attrib["Id"]: r.attrib["Target"] for r in
                     ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
        workbook = ET.fromstring(book.read("xl/workbook.xml"))
        sheet = next((s for s in workbook.findall("m:sheets/m:sheet", NS)
                      if s.attrib["name"] == GROUP_SHEET), None)
        if sheet is None:
            raise ValueError("Missing expected Facebook group sheet")
        target = relations[sheet.attrib[REL_ID]]
        path = (target.lstrip("/") if target.startswith("/") else
                posixpath.normpath(posixpath.join("xl", target)))
        root = ET.fromstring(book.read(path))
        rel_path = posixpath.join(posixpath.dirname(path), "_rels",
                                 posixpath.basename(path) + ".rels")
        sheet_relations = {}
        if rel_path in book.namelist():
            sheet_relations = {r.attrib["Id"]: r.attrib["Target"] for r in
                               ET.fromstring(book.read(rel_path))
                               if r.attrib.get("Type", "").endswith("/hyperlink")}
        hyperlinks = {h.attrib["ref"]: sheet_relations.get(h.attrib.get(REL_ID), "")
                      for h in root.findall("m:hyperlinks/m:hyperlink", NS)}
        rows = []
        for row in root.findall("m:sheetData/m:row", NS):
            number = int(row.attrib["r"])
            if number < 3:
                continue
            cells = {}
            for cell in row.findall("m:c", NS):
                ref = cell.attrib["r"]
                value = cell.find("m:v", NS)
                text = value.text or "" if value is not None else ""
                if cell.attrib.get("t") == "s":
                    text = strings[int(text)] if text else ""
                elif cell.attrib.get("t") == "inlineStr":
                    text = "".join(t.text or "" for t in cell.findall(".//m:t", NS))
                # Formula results are not needed for links or the source metadata.
                if cell.find("m:f", NS) is not None:
                    text = ""
                cells[re.sub(r"\d+$", "", ref)] = str(text).strip()
            cells["_hyperlink"] = hyperlinks.get("D" + str(number), "")
            rows.append((number, cells))
        return rows


def extract_groups(source):
    channels, seen, duplicates, invalid = [], set(), [], []
    for number, cells in sheet_rows(source):
        candidates = [canonical_group_link(cells.get(key)) for key in ("D", "_hyperlink")]
        valid = [item for item in candidates if item]
        if not valid:
            if cells.get("D") or cells.get("_hyperlink"):
                invalid.append(number)
            continue
        if len({item[1].lower() for item in valid}) > 1:
            raise ValueError(f"Visible URL and hyperlink disagree at row {number}")
        link, target = valid[0]
        identity = target.lower()
        if identity in seen:
            duplicates.append(number)
            continue
        seen.add(identity)
        note_parts = [f"Import: {source.name}; {GROUP_SHEET}!D{number}"]
        for col, label in (("G", "Priority"), ("C", "Customer"), ("F", "Source"),
                           ("H", "Approach"), ("N", "Note")):
            if cells.get(col):
                note_parts.append(label + ": " + cells[col])
        if not target.isdigit():
            note_parts.insert(1, "Vanity link: numeric Facebook ID not yet verified")
        channels.append({
            "id": str(uuid.uuid5(uuid.NAMESPACE_URL, "himoto/facebook/group/" + identity)),
            "platform": "facebook",
            "channel_name": (cells.get("B") or target)[:160],
            "channel_type": "Nh\u00f3m",
            "link": link,
            "target_id": target,
            "note": " | ".join(note_parts)[:500],
        })
    return channels, {"source": source.name, "sheet": GROUP_SHEET,
                      "unique_groups": len(channels),
                      "numeric_ids": sum(c["target_id"].isdigit() for c in channels),
                      "vanity_links": sum(not c["target_id"].isdigit() for c in channels),
                      "duplicate_rows_skipped": duplicates, "invalid_rows_skipped": invalid}


def render_sql(channels, summary):
    payload = json.dumps(channels, ensure_ascii=False, indent=2)
    if "$himoto_import$" in payload:
        raise ValueError("Unexpected SQL delimiter in source")
    return """-- Himoto Facebook group import, generated from the original XLSX.
-- Existing rows are preserved. Running this file again will not add duplicates.
-- Vanity URLs are catalogued, not represented as verified numeric Facebook IDs.
-- Only numeric IDs are added to the monitoring groups table.
-- Execute in Supabase SQL Editor for project gkvchjytophvadefzxnp.
BEGIN;
CREATE TABLE IF NOT EXISTS public.managed_channels (
  id text PRIMARY KEY,
  platform text NOT NULL,
  channel_name text NOT NULL,
  channel_type text NOT NULL,
  link text,
  target_id text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.groups (
  id text PRIMARY KEY,
  name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
-- The app talks to these tables through its server-only service role key.
ALTER TABLE public.managed_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.managed_channels, public.groups TO service_role;

CREATE TEMP TABLE himoto_group_import ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset($himoto_import$
""" + payload + """
$himoto_import$::jsonb) AS item (
  id text, platform text, channel_name text, channel_type text,
  link text, target_id text, note text
);

INSERT INTO public.managed_channels
  (id, platform, channel_name, channel_type, link, target_id, note)
SELECT i.id, i.platform, i.channel_name, i.channel_type, i.link, i.target_id, i.note
FROM himoto_group_import i
WHERE NOT EXISTS (
  SELECT 1 FROM public.managed_channels c
  WHERE lower(c.platform) = 'facebook'
    AND lower(c.channel_type) IN ('nhóm', 'group', 'nhom')
    AND (lower(c.target_id) = lower(i.target_id)
      OR lower(rtrim(split_part(c.link, '?', 1), '/')) = lower(rtrim(i.link, '/')))
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name)
SELECT target_id, channel_name FROM himoto_group_import
WHERE target_id ~ '^[0-9]+$'
ON CONFLICT (id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;
-- Expected unique source groups: """ + str(summary["unique_groups"]) + """
-- Numeric IDs: """ + str(summary["numeric_ids"]) + "; vanity links: " + str(summary["vanity_links"]) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--output", type=Path, default=Path("supabase_import_himoto_groups.sql"))
    args = parser.parse_args()
    channels, summary = extract_groups(args.source)
    if not channels:
        raise SystemExit("No valid Facebook group URLs found; nothing written")
    args.output.write_text(render_sql(channels, summary), encoding="utf-8")
    args.output.with_suffix(".summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=True))
    print("SQL output:", args.output)


if __name__ == "__main__":
    main()

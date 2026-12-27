// A small XML reader for the parts of a spreadsheet file, written by hand because the tests drive these
// modules under Node, which has no DOMParser.
//
// It is a tokenizer, not a validator: it walks well-formed XML and yields its tags and text, and makes
// no attempt to diagnose a broken document. Namespace prefixes are dropped from tag and attribute
// names, so `<x:row>` and `<row>` read the same and `r:id` is `id`; some writers prefix every tag.

const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Text with its character references and the five named entities decoded. */
export function decodeEntities(text) {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, body) => {
    if (!body.startsWith("#")) return Object.hasOwn(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : whole;
    const codePoint = body.startsWith("#x") ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    // A reference past the end of Unicode is left as written: String.fromCodePoint throws on one, and
    // a picked file must never be able to crash the page that reads it.
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : whole;
  });
}

function localName(name) {
  const colon = name.indexOf(":");
  return colon === -1 ? name : name.slice(colon + 1);
}

function readAttributes(source) {
  const attributes = {};
  const pattern = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    attributes[localName(match[1])] = decodeEntities(match[2] ?? match[3]);
  }
  return attributes;
}

/** Where the tag opened at `tagStart` closes: its first `>` outside a quoted attribute value, where
 *  a bare `>` is legal and real files have one (a number format such as `[>0]h:mm`, a tab named
 *  `Notes -> Later`). -1 when the tag never closes. */
function findTagEnd(xml, tagStart) {
  let quote = null;
  for (let index = tagStart + 1; index < xml.length; index += 1) {
    const character = xml[index];
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === '"' || character === "'") quote = character;
    else if (character === ">") return index;
  }
  return -1;
}

/** The document's tokens, in order: `{ type: "open", name, attributes, selfClosing }`,
 *  `{ type: "close", name }` and `{ type: "text", text }`. Declarations, comments and processing
 *  instructions are skipped. A tag also says where it is, for the code that changes a part in its own
 *  text: `start` and `end`, the offsets of its `<` and of the character after its `>`, and
 *  `qualifiedName`, its name as written, prefix included. */
export function* xmlTokens(xml) {
  let position = 0;
  while (position < xml.length) {
    const tagStart = xml.indexOf("<", position);
    if (tagStart === -1) break;
    if (tagStart > position) yield { type: "text", text: decodeEntities(xml.slice(position, tagStart)) };

    if (xml.startsWith("<!--", tagStart)) {
      const end = xml.indexOf("-->", tagStart);
      position = end === -1 ? xml.length : end + 3;
    } else if (xml.startsWith("<![CDATA[", tagStart)) {
      const end = xml.indexOf("]]>", tagStart);
      const stop = end === -1 ? xml.length : end;
      yield { type: "text", text: xml.slice(tagStart + 9, stop) };
      position = stop + 3;
    } else {
      const tagEnd = findTagEnd(xml, tagStart);
      if (tagEnd === -1) break;
      const body = xml.slice(tagStart + 1, tagEnd);
      position = tagEnd + 1;
      if (body.startsWith("?") || body.startsWith("!")) continue;
      if (body.startsWith("/")) {
        yield { type: "close", name: localName(body.slice(1).trim()), qualifiedName: body.slice(1).trim(), start: tagStart, end: position };
        continue;
      }
      const selfClosing = body.endsWith("/");
      const content = selfClosing ? body.slice(0, -1) : body;
      const nameEnd = content.search(/\s/);
      const qualifiedName = nameEnd === -1 ? content : content.slice(0, nameEnd);
      const name = localName(qualifiedName);
      const attributes = nameEnd === -1 ? {} : readAttributes(content.slice(nameEnd));
      yield { type: "open", name, qualifiedName, attributes, selfClosing, start: tagStart, end: position };
    }
  }
}

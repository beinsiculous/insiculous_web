"""What an episode's wikitext says: its cases, its songs, and which episode it is. No network."""
import re

LINK = re.compile(r"\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]")
TOP_HEADING = re.compile(r"^==[ \t]*([^=\n][^\n]*?)[ \t]*==[ \t]*$", re.MULTILINE)
CASE_HEADING = re.compile(r"^===[ \t]*([^=\n][^\n]*?)[ \t]*===[ \t]*$", re.MULTILINE)
GROUPED_CASE_HEADING = re.compile(r"^====[ \t]*([^=\n][^\n]*?)[ \t]*====[ \t]*$", re.MULTILINE)
FIELD = re.compile(r"^\*\s*'''\s*(.+?)\s*:?\s*'''\s*:?\s*$")
ITEM = re.compile(r"^\*\*+\s*(.*)$")
FIELD_NAMES = {"diagnosis": "diagnoses", "diagnoses": "diagnoses", "doctors": "doctors", "doctor": "doctors",
               "treatment": "treatments", "treatments": "treatments"}
ATTRIBUTES = re.compile(r"^\s*(?:(?:align|style|scope|colspan|rowspan|class|width)\s*=\s*\"[^\"]*\"\s*)+\|")


def page_title(target):
    """A link's target as the wiki titles the page: underscores are spaces, the first letter is a capital."""
    title = " ".join(target.replace("_", " ").split())
    return title[:1].upper() + title[1:]


def plain(text):
    """Wikitext as a reader sees it: no references, tags, link brackets or quote marks."""
    text = re.sub(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>", "", text, flags=re.DOTALL)
    text = re.sub(r"<[^>]+>", " ", text)
    text = LINK.sub(lambda link: link.group(2) if link.group(2) else link.group(1), text)
    text = re.sub(r"'{2,}", "", text)
    return " ".join(text.split())


def top_sections(text):
    """The page's == sections ==, by heading."""
    parts = TOP_HEADING.split(text)
    return {parts[index].strip(): parts[index + 1] for index in range(1, len(parts) - 1, 2)}


def section_starting(text, word):
    for heading, body in top_sections(text).items():
        if heading.lower().startswith(word):
            return body
    return None


def credited_doctor(item):
    """One line of a case's Doctors list: who, linked or not, and the role in brackets after the name."""
    links = LINK.findall(item)
    name = page_title(links[0][0]) if links and links[0][0].strip() else None
    after_name = LINK.sub(" ", item, count=1) if name else item
    role = re.findall(r"\(([^()]*)\)", plain(after_name))
    written = plain(LINK.sub(lambda link: link.group(2) or link.group(1), item, count=1) if name else item)
    return {"name": name, "written": re.sub(r"\s*\([^()]*\)\s*$", "", written).strip(),
            "role": " ".join(role[-1].lower().split()) if role else ""}


def medical_notes(text):
    """The cases of an episode page, in the order the wiki lists them. None when the page has no such
    section, which is not the same as a section with no case in it."""
    notes = section_starting(text, "medical notes")
    if notes is None:
        return None
    parts = CASE_HEADING.split(notes)
    blocks = []
    for index in range(1, len(parts) - 1, 2):
        # An episode told in several timelines groups its cases one level down, under a heading for each.
        grouped = GROUPED_CASE_HEADING.split(parts[index + 1])
        if len(grouped) > 1:
            group = plain(parts[index])
            blocks += [(grouped[inner], grouped[inner + 1], group) for inner in range(1, len(grouped) - 1, 2)]
        else:
            blocks.append((parts[index], parts[index + 1], None))
    cases = []
    for heading, body, group in blocks:
        case = {"patient": plain(heading) + (" (%s)" % group if group else ""), "patientLinks": [page_title(link[0]) for link in LINK.findall(heading) if link[0].strip()],
                "diagnoses": [], "doctors": [], "treatments": []}
        field = None
        for line in body.splitlines():
            named = FIELD.match(line.strip())
            item = ITEM.match(line.strip())
            if named:
                field = FIELD_NAMES.get(named.group(1).strip().lower())
            elif item and field:
                content = item.group(1).strip()
                if not plain(content):
                    continue
                case[field].append(credited_doctor(content) if field == "doctors" else plain(content))
            elif line.strip() and not line.strip().startswith("*"):
                field = None
        cases.append(case)
    return cases


def music(text):
    """The songs of an episode page, in the table's order. The Scene column is the wiki's prose and is not read."""
    table = section_starting(text, "music")
    if table is None:
        return []
    songs = []
    for row in re.split(r"^\|-.*$", table, flags=re.MULTILINE)[1:]:
        cells = []
        for line in row.splitlines():
            if line.startswith("|}"):
                break
            if line.startswith("!"):
                cells = None
                break
            if line.startswith("|"):
                cells.extend(re.split(r"\|\|", line[1:]))
            elif cells:
                cells[-1] += "\n" + line
        if not cells or len(cells) < 2:
            continue
        cells = [ATTRIBUTES.sub("", cell) for cell in cells]
        song = first_line(cells[0]).strip("\"“” ")
        performer = first_line(cells[1])
        if song:
            songs.append({"song": song, "performer": performer})
    return songs


def first_line(cell):
    """A table cell's first line with anything on it: a cell may open with an empty one."""
    return next((plain(line) for line in cell.split("\n") if plain(line)), "")


def episode_identity(text):
    """(show tag, season, episode as written) from the page's infobox, or None when it is not an episode page."""
    box = re.search(r"\{\{\s*Episode Season (\d+) \((\w+)\)", text[:500])
    if not box:
        return None
    number = re.search(r"\|\s*episode\s*=\s*([^\n|]+)", text[:800])
    return box.group(2), box.group(1), number.group(1).strip() if number else ""


def infobox_field(text, name):
    """The raw value of one infobox field, or an empty string."""
    found = re.search(r"\|\s*" + re.escape(name) + r"\s*=(.*?)(?=\n\|\s*[\w ]+?\s*=|\n\}\})", text, flags=re.DOTALL)
    return found.group(1).strip() if found else ""
